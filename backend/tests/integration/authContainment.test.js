// backend/tests/integration/authContainment.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');

const app = require('../../server');
const testDbReplSet = require('../helpers/testDbReplSet');
const User = require('../../models/User');
const RefreshToken = require('../../models/RefreshToken');
const AccountDelegation = require('../../models/AccountDelegation');
const { generateAccessToken, generateRefreshToken, generateTokenFamilyId, hashToken, getRefreshTokenExpiresAt } = require('../../utils/tokenUtils');

jest.setTimeout(30000);

describe('Phase A2-1a Security & Session Containment Integration Suite', () => {
  const password = 'Password123!';
  let ownerAdmin;
  let delegateUser;
  let thirdUser;
  let ownerToken;
  let delegateToken;

  beforeAll(async () => {
    await testDbReplSet.connect();
    await User.deleteMany({
      username: { $in: ['a21a_owner_admin', 'a21a_delegate_user', 'a21a_third_user'] },
    });

    const hashedPassword = await bcrypt.hash(password, 10);
    ownerAdmin = await User.create({
      username: 'a21a_owner_admin',
      password: hashedPassword,
      role: 'admin',
    });
    delegateUser = await User.create({
      username: 'a21a_delegate_user',
      password: hashedPassword,
      role: 'manager',
    });
    thirdUser = await User.create({
      username: 'a21a_third_user',
      password: hashedPassword,
      role: 'viewer',
    });

    await AccountDelegation.deleteMany({
      $or: [
        { delegator: ownerAdmin._id },
        { delegate: delegateUser._id },
      ],
    });

    await AccountDelegation.create({
      delegator: ownerAdmin._id,
      delegate: delegateUser._id,
      relationship: 'spouse',
      permissions: 'full_access',
      status: 'active',
    });

    ownerToken = generateAccessToken(ownerAdmin);
    delegateToken = generateAccessToken(delegateUser);
  });

  afterAll(async () => {
    await AccountDelegation.deleteMany({
      $or: [
        { delegator: ownerAdmin._id },
        { delegate: delegateUser._id },
      ],
    });
    await RefreshToken.deleteMany({
      userId: { $in: [ownerAdmin._id, delegateUser._id, thirdUser._id] },
    });
    await User.deleteMany({
      _id: { $in: [ownerAdmin._id, delegateUser._id, thirdUser._id] },
    });
    await testDbReplSet.closeDatabase();
  });

  describe('1. Server-Side 2FA Setup, Password Re-Auth & Monotonic Replay Protection', () => {
    let serverSecret;
    let backupCodes;

    it('rejects verify-setup with wrong password and ignores client-supplied secret', async () => {
      const setupRes = await request(app)
        .post('/api/auth/2fa/setup')
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(setupRes.statusCode).toBe(200);
      expect(setupRes.headers['x-request-id']).toBeDefined();
      serverSecret = setupRes.body.secret;

      const attackerSecret = speakeasy.generateSecret({ length: 20 }).base32;
      const attackerCode = speakeasy.totp({ secret: attackerSecret, encoding: 'base32' });

      // Wrong password rejected with 401
      const wrongPassRes = await request(app)
        .post('/api/auth/2fa/verify-setup')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ password: 'WrongPassword!', code: attackerCode });
      expect(wrongPassRes.statusCode).toBe(401);

      // Valid password + attacker's client-supplied secret rejected with 400
      const spoofedRes = await request(app)
        .post('/api/auth/2fa/verify-setup')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ password, secret: attackerSecret, code: attackerCode });
      expect(spoofedRes.statusCode).toBe(400);
    });

    it('enables 2FA with valid password + server-side pending secret and blocks TOTP replay', async () => {
      const validCode = speakeasy.totp({ secret: serverSecret, encoding: 'base32' });
      const verifyRes = await request(app)
        .post('/api/auth/2fa/verify-setup')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ password, code: validCode });

      expect(verifyRes.statusCode).toBe(200);
      expect(verifyRes.body.backupCodes).toHaveLength(10);
      backupCodes = verifyRes.body.backupCodes;

      // Attempt to login with the exact same TOTP code in the same timestep -> 401 replay rejected
      const loginStep1 = await request(app)
        .post('/api/auth/login')
        .send({ username: 'a21a_owner_admin', password });
      expect(loginStep1.body.require2FA).toBe(true);

      const replayRes = await request(app)
        .post('/api/auth/login/2fa')
        .send({ tempToken: loginStep1.body.tempToken, code: validCode });
      expect(replayRes.statusCode).toBe(401);

      // Backup code still works without touching lastTotpTimestep
      const backupRes = await request(app)
        .post('/api/auth/login/2fa')
        .send({ tempToken: loginStep1.body.tempToken, backupCode: backupCodes[0] });
      expect(backupRes.statusCode).toBe(200);
      expect(backupRes.body.token).toBeDefined();

      // Disable 2FA cleanly so later tests can log in directly
      const disableRes = await request(app)
        .post('/api/auth/2fa/disable')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ password });
      expect(disableRes.statusCode).toBe(200);
    });
  });

  describe('2. Refresh Token Family Revocation, Grace Window & Idempotent Logout', () => {
    it('omits Set-Cookie during 10s multi-tab grace window and revokes family on logout (0s grace)', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ username: 'a21a_owner_admin', password });

      expect(loginRes.statusCode).toBe(200);
      const rt1Cookie = loginRes.headers['set-cookie'].find((c) => c.startsWith('refreshToken='));
      expect(rt1Cookie).toBeDefined();

      // Tab A rotates RT1 -> RT2
      const tabARes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', rt1Cookie);
      expect(tabARes.statusCode).toBe(200);
      const rt2Cookie = tabARes.headers['set-cookie'].find((c) => c.startsWith('refreshToken='));
      expect(rt2Cookie).toBeDefined();

      // Tab B presents RT1 within 10s grace window -> succeeds WITHOUT Set-Cookie
      const tabBRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', rt1Cookie);
      expect(tabBRes.statusCode).toBe(200);
      expect(tabBRes.body.token).toBeDefined();
      expect(tabBRes.headers['set-cookie']).toBeUndefined();

      // Logout with an expired access JWT still succeeds (idempotent) and revokes family with 0s grace
      const expiredJwt = jwt.sign(
        { user: { id: ownerAdmin._id.toString(), role: 'admin' } },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '-10s' }
      );
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${expiredJwt}`)
        .set('Cookie', rt2Cookie);
      expect(logoutRes.statusCode).toBe(200);

      // Immediate refresh with RT2 after logout -> 401 (0s post-logout grace)
      const postLogoutRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', rt2Cookie);
      expect(postLogoutRefresh.statusCode).toBe(401);
    });

    it('rejects /refresh with untrusted Origin header (403 CSRF)', async () => {
      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Origin', 'https://evil-site.example')
        .set('Cookie', 'refreshToken=dummy');
      expect(res.statusCode).toBe(403);
    });

    it('preserves delegation metadata and clamped role across refresh rotation', async () => {
      const rawRt = generateRefreshToken();
      await RefreshToken.create({
        userId: ownerAdmin._id,
        tokenHash: hashToken(rawRt),
        familyId: generateTokenFamilyId(),
        expiresAt: getRefreshTokenExpiresAt(),
        isDelegatedSession: true,
        delegatedFrom: delegateUser._id,
        delegationPermissions: 'full_access',
      });

      const refreshRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `refreshToken=${rawRt}`);
      expect(refreshRes.statusCode).toBe(200);
      expect(refreshRes.body.user.role).toBe('manager');
      expect(refreshRes.body.user.isDelegatedSession).toBe(true);
    });
  });

  describe('3. Delegated Session Containment', () => {
    it('clamps admin->manager, blocks security/admin/profile/backup routes, and blocks delegation hopping', async () => {
      // Switch from delegateUser into ownerAdmin
      const switchRes = await request(app)
        .post('/api/users/switch-account')
        .set('Authorization', `Bearer ${delegateToken}`)
        .send({ targetUserId: ownerAdmin._id.toString() });

      expect(switchRes.statusCode).toBe(200);
      expect(switchRes.body.user.role).toBe('manager');
      expect(switchRes.body.user.isDelegatedSession).toBe(true);
      const delegatedJwt = switchRes.body.token;

      // Sensitive endpoints must return 403
      const blockedChecks = [
        request(app).put('/api/users/profile').set('Authorization', `Bearer ${delegatedJwt}`).send({ fullName: 'Hacked' }),
        request(app).post('/api/auth/2fa/setup').set('Authorization', `Bearer ${delegatedJwt}`),
        request(app).get('/api/auth/audit-logs').set('Authorization', `Bearer ${delegatedJwt}`),
        request(app).post('/api/users/delegations').set('Authorization', `Bearer ${delegatedJwt}`).send({ targetUsername: 'a21a_third_user', permissions: 'view_only' }),
        request(app).get('/api/admin/users').set('Authorization', `Bearer ${delegatedJwt}`),
        request(app).get('/api/admin/backup/status').set('Authorization', `Bearer ${delegatedJwt}`),
        // Delegation hopping to thirdUser -> 403
        request(app).post('/api/users/switch-account').set('Authorization', `Bearer ${delegatedJwt}`).send({ targetUserId: thirdUser._id.toString() }),
      ];

      const results = await Promise.all(blockedChecks);
      results.forEach((res) => {
        expect(res.statusCode).toBe(403);
      });

      // GET /switchable-accounts returns strictly primary owner when delegated
      const switchableRes = await request(app)
        .get('/api/users/switchable-accounts')
        .set('Authorization', `Bearer ${delegatedJwt}`);
      expect(switchableRes.statusCode).toBe(200);
      expect(switchableRes.body.accounts).toHaveLength(1);
      expect(switchableRes.body.accounts[0].id).toBe(delegateUser._id.toString());

      // Switching back to primary owner succeeds and restores native role + isDelegatedSession: false
      const backRes = await request(app)
        .post('/api/users/switch-account')
        .set('Authorization', `Bearer ${delegatedJwt}`)
        .send({ targetUserId: delegateUser._id.toString() });
      expect(backRes.statusCode).toBe(200);
      expect(backRes.body.user.isDelegatedSession).toBe(false);
      expect(backRes.body.user.delegatedFrom).toBeNull();
    });
  });
});
