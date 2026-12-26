// backend/validationSchemas/bankAccountSchemas.js
const { z } = require('zod');
const { mongoIdSchema, paramsIdSchema, optionalString } = require('./commonSchemas');

const ALLOWED_ACCOUNT_TYPES = ['Bank', 'Cash', 'Prepaid', 'EWallet'];
const ALLOWED_LEGACY_BUCKETS = ['bank', 'cash', 'prepaid'];

const bankAccountParamsSchema = paramsIdSchema;

const listBankAccountsQuerySchema = z
  .object({
    includeArchived: z
      .enum(['true', 'false'])
      .optional(),
    accountType: z.enum(ALLOWED_ACCOUNT_TYPES).optional(),
    legacyBucket: z.enum(ALLOWED_LEGACY_BUCKETS).optional(),
  })
  .strict();

const last4Schema = z
  .string({ message: 'last4 must be a string' })
  .trim()
  .refine((val) => val === '' || /^\d{4}$/.test(val), {
    message: 'last4 must be empty or exactly 4 digits',
  })
  .optional();

const LAST4_REQUIRED_ACCOUNT_TYPES = ['Bank', 'Prepaid'];

const createBankAccountSchema = z
  .object({
    name: z
      .string({ message: 'Account name is required' })
      .trim()
      .min(1, 'Account name cannot be empty')
      .max(100, 'Account name cannot exceed 100 characters'),
    accountType: z.enum(ALLOWED_ACCOUNT_TYPES, {
      message: `accountType must be one of: ${ALLOWED_ACCOUNT_TYPES.join(', ')}`,
    }),
    institution: optionalString('Institution', 100),
    last4: last4Schema,
    openingBalance: z
      .number({ message: 'openingBalance must be a valid number' })
      .finite('openingBalance must be finite')
      .default(0),
    isDefault: z.boolean().optional(),
    notes: optionalString('Notes', 500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (LAST4_REQUIRED_ACCOUNT_TYPES.includes(data.accountType)) {
      const normalized = typeof data.last4 === 'string' ? data.last4.trim() : '';
      if (!/^\d{4}$/.test(normalized)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['last4'],
          message: `last4 (4 digits) is required for ${data.accountType} accounts`,
        });
      }
    }
  });

const updateBankAccountSchema = z
  .object({
    name: z
      .string({ message: 'Account name must be a string' })
      .trim()
      .min(1, 'Account name cannot be empty')
      .max(100, 'Account name cannot exceed 100 characters')
      .optional(),
    accountType: z
      .enum(ALLOWED_ACCOUNT_TYPES, {
        message: `accountType must be one of: ${ALLOWED_ACCOUNT_TYPES.join(', ')}`,
      })
      .optional(),
    institution: optionalString('Institution', 100),
    last4: last4Schema,
    isDefault: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    notes: optionalString('Notes', 500),
  })
  .strict()
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided for update',
  });

const userFeatureFlagsParamsSchema = z
  .object({
    userId: mongoIdSchema,
  })
  .strict();

const updateUserFeatureFlagsSchema = z
  .object({
    multiBankLiquidBalanceEnabled: z.boolean({
      message: 'multiBankLiquidBalanceEnabled must be a boolean',
    }),
  })
  .strict();

module.exports = {
  ALLOWED_ACCOUNT_TYPES,
  ALLOWED_LEGACY_BUCKETS,
  bankAccountParamsSchema,
  listBankAccountsQuerySchema,
  createBankAccountSchema,
  updateBankAccountSchema,
  userFeatureFlagsParamsSchema,
  updateUserFeatureFlagsSchema,
};
