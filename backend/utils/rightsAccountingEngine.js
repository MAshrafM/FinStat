// backend/utils/rightsAccountingEngine.js
/**
 * Pure, deterministic EGX Subscription Rights (Rights Issues) accounting engine (Phase 5a — W5a / ADR-05).
 * Zero database calls, exact integer-piastre conservation.
 *
 * Scenarios supported:
 * 1. Grant (RightsGrant): 0 cash, 0 cost basis; creates granted rights lots.
 * 2. Buy tradable rights (RightsBuy): creates purchased rights lots with exact piastre cost basis.
 * 3. Sell rights (RightsSell):
 *    - Granted rights -> Return of Capital reducing open underlying stock lots proportionally
 *      in integer piastres (remainder piastres to largest open lot), floored strictly at 0;
 *      any excess proceeds above open cost basis are booked as realized capital gain.
 *    - Purchased rights -> standard realized P&L (netProceeds - purchasedRightsCostBasis).
 * 4. Exercise rights (RightsExercise): retires rights lots FIFO, rolling retired purchased-rights
 *    cost basis + subscription cash + fees into the new underlying share lot.
 * 5. Expire worthless (RightsExpire): 0 cash; granted rights -> 0 P&L audit record;
 *    purchased rights -> realized capital loss (-purchasedRightsCostBasis).
 */

const { toPiastres } = require('./currencyUtils');

function resolvePiastres(piastreVal, decimalVal) {
  if (typeof piastreVal === 'number' && Number.isFinite(piastreVal) && piastreVal !== 0) {
    return Math.round(piastreVal);
  }
  return toPiastres(decimalVal || 0);
}

/**
 * Applies a Return-of-Capital cost-basis reduction proportionally across open underlying share lots
 * in exact integer piastres. Any integer-division remainder piastres are allocated to the largest
 * open lot with remaining headroom, guaranteeing exact 0-piastre conservation and lot.price >= 0.
 *
 * @param {Array} activeLots - Mutable array of active underlying share lots
 * @param {number} netProceedsInPiastres - Net sale proceeds from granted rights (integer piastres)
 * @returns {{ costBasisReductionInPiastres: number, excessRealizedGainInPiastres: number }}
 */
function applyReturnOfCapitalReduction(activeLots, netProceedsInPiastres) {
  const proceedsP = Math.max(0, Math.round(Number(netProceedsInPiastres) || 0));
  if (proceedsP === 0) {
    return { costBasisReductionInPiastres: 0, excessRealizedGainInPiastres: 0 };
  }

  if (!Array.isArray(activeLots) || activeLots.length === 0) {
    return { costBasisReductionInPiastres: 0, excessRealizedGainInPiastres: proceedsP };
  }

  const lotCosts = activeLots.map((lot) => {
    const shares = Math.max(0, Number(lot.remainingShares || 0));
    const price = Math.max(0, Number(lot.price || 0));
    return Math.max(0, Math.round(shares * price * 100));
  });

  const totalOpenCostP = lotCosts.reduce((sum, c) => sum + c, 0);
  if (totalOpenCostP <= 0) {
    return { costBasisReductionInPiastres: 0, excessRealizedGainInPiastres: proceedsP };
  }

  const reductionP = Math.min(proceedsP, totalOpenCostP);
  const excessP = proceedsP - reductionP;

  // Proportional integer floor allocation
  const allocations = lotCosts.map((c) => {
    if (c <= 0) return 0;
    return Math.min(c, Math.floor((reductionP * c) / totalOpenCostP));
  });

  let allocatedSum = allocations.reduce((sum, a) => sum + a, 0);
  let remainderP = reductionP - allocatedSum;

  // Allocate any remainder piastres to the largest open lot(s) with headroom
  if (remainderP > 0) {
    const indicesByCostDesc = lotCosts
      .map((cost, idx) => ({ cost, idx }))
      .sort((a, b) => b.cost - a.cost || a.idx - b.idx);

    for (const { idx } of indicesByCostDesc) {
      if (remainderP <= 0) break;
      const headroom = lotCosts[idx] - allocations[idx];
      if (headroom > 0) {
        const add = Math.min(headroom, remainderP);
        allocations[idx] += add;
        remainderP -= add;
      }
    }
  }

  // Apply reductions cleanly so lot.price >= 0
  for (let i = 0; i < activeLots.length; i += 1) {
    if (allocations[i] <= 0) continue;
    const lot = activeLots[i];
    const newCostP = Math.max(0, lotCosts[i] - allocations[i]);
    const shares = Number(lot.remainingShares || 0);
    lot.price = shares > 0 ? newCostP / 100 / shares : 0;
    lot.totalValue = Number((newCostP / 100).toFixed(2));
  }

  return {
    costBasisReductionInPiastres: reductionP,
    excessRealizedGainInPiastres: excessP,
  };
}

/**
 * Consumes rights units FIFO from `rightsLots`, optionally prioritizing a specific source
 * ('granted' | 'purchased'). Tracks exact integer-piastre purchased cost basis consumed.
 */
function consumeRightsLots(rightsLots, unitsRequested, preferredSource = null) {
  let remaining = Math.max(0, Number(unitsRequested) || 0);
  let grantedUnitsConsumed = 0;
  let purchasedUnitsConsumed = 0;
  let purchasedCostInPiastres = 0;

  if (!Array.isArray(rightsLots) || rightsLots.length === 0 || remaining <= 0) {
    return { grantedUnitsConsumed, purchasedUnitsConsumed, purchasedCostInPiastres };
  }

  const passOrders = preferredSource
    ? [
        (lot) => lot.source === preferredSource,
        (lot) => lot.source !== preferredSource,
      ]
    : [() => true];

  for (const matches of passOrders) {
    for (const lot of rightsLots) {
      if (remaining <= 1e-9) break;
      if (lot.remainingRights <= 1e-9 || !matches(lot)) continue;

      const take = Math.min(lot.remainingRights, remaining);
      if (lot.source === 'purchased') {
        const costForTake =
          take >= lot.remainingRights - 1e-9
            ? lot.remainingCostInPiastres
            : Math.round((take / lot.remainingRights) * lot.remainingCostInPiastres);
        purchasedCostInPiastres += costForTake;
        lot.remainingCostInPiastres = Math.max(0, lot.remainingCostInPiastres - costForTake);
        purchasedUnitsConsumed += take;
      } else {
        grantedUnitsConsumed += take;
      }

      lot.remainingRights = Math.max(0, lot.remainingRights - take);
      remaining = Math.max(0, remaining - take);
    }
  }

  // Prune depleted lots
  for (let i = rightsLots.length - 1; i >= 0; i -= 1) {
    if (rightsLots[i].remainingRights <= 1e-6) {
      rightsLots.splice(i, 1);
    }
  }

  return {
    grantedUnitsConsumed,
    purchasedUnitsConsumed,
    purchasedCostInPiastres,
  };
}

/**
 * Summarizes remaining unexercised/unexpired rights lots.
 */
function summarizeRightsLots(rightsLots) {
  let remainingGrantedRights = 0;
  let remainingPurchasedRights = 0;
  let remainingPurchasedRightsCostInPiastres = 0;

  for (const lot of Array.isArray(rightsLots) ? rightsLots : []) {
    if (lot.source === 'purchased') {
      remainingPurchasedRights += Number(lot.remainingRights || 0);
      remainingPurchasedRightsCostInPiastres += Math.round(Number(lot.remainingCostInPiastres || 0));
    } else {
      remainingGrantedRights += Number(lot.remainingRights || 0);
    }
  }

  return {
    remainingRights: Number((remainingGrantedRights + remainingPurchasedRights).toFixed(4)),
    remainingGrantedRights: Number(remainingGrantedRights.toFixed(4)),
    remainingPurchasedRights: Number(remainingPurchasedRights.toFixed(4)),
    remainingPurchasedRightsCostInPiastres,
    remainingPurchasedRightsCost: Number((remainingPurchasedRightsCostInPiastres / 100).toFixed(2)),
  };
}

module.exports = {
  resolvePiastres,
  applyReturnOfCapitalReduction,
  consumeRightsLots,
  summarizeRightsLots,
};
