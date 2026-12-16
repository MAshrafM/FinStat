// backend/validationSchemas/fractionalRealEstateSchemas.js
const { z } = require('zod');

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const objectIdSchema = z.string().regex(objectIdRegex, 'Invalid ID format');
const paymentMethodEnum = z.enum(['Bank', 'Cash', 'Prepaid']);

const fractionalParamsSchema = z.object({
  id: objectIdSchema,
});

const rentalParamsSchema = z.object({
  id: objectIdSchema,
  rentalId: objectIdSchema,
});

const installmentParamsSchema = z.object({
  id: objectIdSchema,
  installmentId: objectIdSchema,
});

const purchaseParamsSchema = z.object({
  id: objectIdSchema,
  purchaseId: objectIdSchema,
});

const exitParamsSchema = z.object({
  id: objectIdSchema,
  exitId: objectIdSchema,
});

const listQuerySchema = z.object({
  provider: z.enum(['all', 'SAFE_Madinet_Masr', 'Nawy_Shares']).optional(),
  status: z.enum(['all', 'active', 'partially_exited', 'exited']).optional(),
});

const createFractionalSchema = z
  .object({
    provider: z.enum(['SAFE_Madinet_Masr', 'Nawy_Shares']),
    fundingType: z.enum(['fully_funded', 'installment']).optional(),
    investmentOption: z.enum(['rented', 'off_plan']).optional(),
    propertyName: z.string().trim().min(1, 'Property name is required').max(120),
    developer: z.string().trim().max(100).optional().default(''),
    location: z.string().trim().max(150).optional().default(''),
    totalShares: z.coerce.number().positive('Total shares must be greater than zero'),
    unitPurchasePrice: z.coerce.number().positive('Unit purchase price must be positive'),
    currentUnitPrice: z.coerce.number().positive('Current unit price must be positive').optional(),
    propertyTotalPrice: z.coerce.number().positive('Whole property price must be positive').nullable().optional(),
    propertyTotalShares: z.coerce.number().positive('Property total shares must be positive').nullable().optional(),
    estAnnualCapitalIncreasePct: z.coerce.number().min(0).max(200).nullable().optional(),
    avgAnnualRentalReturnPct: z.coerce.number().min(0).max(200).nullable().optional(),
    purchaseDate: z.coerce.date({ message: 'Valid purchase date is required' }),
    downPayment: z.coerce.number().min(0, 'Down payment cannot be negative').optional(),
    totalContractPrice: z.coerce.number().positive().optional(),
    installmentCount: z.coerce.number().int().min(1).max(120).optional(),
    installmentAmount: z.coerce.number().positive().optional(),
    firstInstallmentDate: z.coerce.date().optional(),
    cadence: z.enum(['monthly', 'quarterly', 'semi_annual', 'annual']).optional().default('monthly'),
    notes: z.string().trim().max(1000).optional().default(''),
    syncToLedger: z.boolean().optional(),
    paymentMethod: paymentMethodEnum.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.provider === 'SAFE_Madinet_Masr') {
      if (data.fundingType === 'installment') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fundingType'],
          message: 'SAFE by Madinet Masr positions must be fully_funded',
        });
      }
    }
    if (data.provider === 'Nawy_Shares') {
      if (data.fundingType === 'fully_funded') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fundingType'],
          message: 'Nawy Shares positions use down payment + installments (no fully_funded option)',
        });
      }
      if (data.investmentOption === 'rented') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['investmentOption'],
          message: 'Nawy Shares positions are off-plan only (no rental option)',
        });
      }
      if (!data.installmentCount || !data.installmentAmount || !data.firstInstallmentDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['installmentCount'],
          message: 'Nawy Shares positions require installmentCount, installmentAmount, and firstInstallmentDate',
        });
      }
    }
  });

const updateFractionalSchema = z
  .object({
    investmentOption: z.enum(['rented', 'off_plan']).optional(),
    propertyName: z.string().trim().min(1).max(120).optional(),
    developer: z.string().trim().max(100).optional(),
    location: z.string().trim().max(150).optional(),
    totalShares: z.coerce.number().positive('Total shares must be greater than zero').optional(),
    unitPurchasePrice: z.coerce.number().positive('Unit purchase price must be positive').optional(),
    purchaseDate: z.coerce.date({ message: 'Valid purchase date is required' }).optional(),
    currentUnitPrice: z.coerce.number().positive('Current unit price must be positive').optional(),
    propertyTotalPrice: z.coerce.number().positive('Whole property price must be positive').nullable().optional(),
    propertyTotalShares: z.coerce.number().positive('Property total shares must be positive').nullable().optional(),
    estAnnualCapitalIncreasePct: z.coerce.number().min(0).max(200).nullable().optional(),
    avgAnnualRentalReturnPct: z.coerce.number().min(0).max(200).nullable().optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update a fractional property',
  });

const addRentalSchema = z
  .object({
    date: z.coerce.date({ message: 'Valid payout date is required' }),
    grossAmount: z.coerce.number().positive('Gross rental amount must be greater than zero'),
    fees: z.coerce.number().min(0).optional().default(0),
    tax: z.coerce.number().min(0).optional().default(0),
    note: z.string().trim().max(300).optional().default(''),
    syncToLedger: z.boolean().optional(),
    paymentMethod: paymentMethodEnum.optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.fees || 0) + (data.tax || 0) > data.grossAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fees'],
        message: 'Fees plus tax cannot exceed gross rental amount',
      });
    }
  });

const payInstallmentSchema = z.object({
  paidDate: z.coerce.date().optional(),
  note: z.string().trim().max(300).optional(),
  syncToLedger: z.boolean().optional(),
  paymentMethod: paymentMethodEnum.optional(),
});

const updateInstallmentSchema = z
  .object({
    dueDate: z.coerce.date().optional(),
    amount: z.coerce.number().positive('Installment amount must be greater than zero').optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update an installment',
  });

const addPurchaseTrancheSchema = z.object({
  date: z.coerce.date({ message: 'Valid purchase date is required' }),
  shares: z.coerce.number().positive('Number of shares must be greater than zero'),
  pricePerShare: z.coerce.number().positive('Price per share must be greater than zero'),
  fees: z.coerce.number().min(0).optional().default(0),
  updateCurrentPrice: z.boolean().optional().default(true),
  note: z.string().trim().max(300).optional().default(''),
  syncToLedger: z.boolean().optional(),
  paymentMethod: paymentMethodEnum.optional(),
});

const recordExitSchema = z
  .object({
    exitType: z.enum(['share_sale', 'early_resale']),
    date: z.coerce.date({ message: 'Valid exit date is required' }),
    sharesSold: z.coerce.number().positive('Shares sold must be greater than zero'),
    salePricePerShare: z.coerce.number().positive('Sale price per share must be greater than zero').optional(),
    salePrice: z.coerce.number().positive('Sale price must be greater than zero').optional(),
    fees: z.coerce.number().min(0).optional().default(0),
    note: z.string().trim().max(300).optional().default(''),
    syncToLedger: z.boolean().optional(),
    paymentMethod: paymentMethodEnum.optional(),
  })
  .superRefine((data, ctx) => {
    const resolvedSalePrice =
      data.salePricePerShare !== undefined
        ? Number((data.sharesSold * data.salePricePerShare).toFixed(2))
        : data.salePrice;
    if (!resolvedSalePrice || resolvedSalePrice <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['salePricePerShare'],
        message: 'Either salePricePerShare or salePrice must be provided and greater than zero',
      });
      return;
    }
    if ((data.fees || 0) > resolvedSalePrice) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fees'],
        message: 'Exit fees cannot exceed gross sale proceeds',
      });
    }
  });

module.exports = {
  fractionalParamsSchema,
  rentalParamsSchema,
  installmentParamsSchema,
  purchaseParamsSchema,
  exitParamsSchema,
  listQuerySchema,
  createFractionalSchema,
  updateFractionalSchema,
  addRentalSchema,
  addPurchaseTrancheSchema,
  payInstallmentSchema,
  updateInstallmentSchema,
  recordExitSchema,
};
