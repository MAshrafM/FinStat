// backend/validationSchemas/smsIngestSchemas.js
const { z } = require('zod');
const { mongoIdSchema, paramsIdSchema, dateStringSchema } = require('./commonSchemas');

const receiveSmsSchema = z
  .object({
    source: z.enum(['sms', 'notification']).default('sms'),
    sender: z.string().trim().max(100, 'sender cannot exceed 100 characters').optional().default(''),
    appName: z.string().trim().max(100, 'appName cannot exceed 100 characters').optional().default(''),
    body: z
      .string({ message: 'SMS or notification body is required' })
      .trim()
      .min(1, 'body cannot be empty')
      .max(2000, 'body cannot exceed 2000 characters'),
    receivedAt: z.string().trim().optional(),
  })
  .strict();

const listPendingSmsQuerySchema = z
  .object({
    status: z.enum(['pending', 'approved', 'dismissed', 'all']).optional().default('pending'),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  })
  .strict();

const approvePendingSmsSchema = z
  .object({
    targetType: z.enum(['CreditCard', 'Expenditure']),
    amount: z.number({ message: 'Amount must be a positive number' }).positive('Amount must be greater than 0'),
    date: dateStringSchema,
    description: z.string({ message: 'Description is required' }).trim().min(1).max(200),
    category: z.string().trim().min(1, 'Category is required').max(100).default('Other'),
    notes: z.string().trim().max(500).optional().default(''),
    currency: z.string().trim().toUpperCase().optional().default('EGP'),
    foreignAmount: z.number().positive().nullish(),
    // CreditCard-specific fields
    creditCardId: mongoIdSchema.optional(),
    cardTxType: z.enum(['Purchase', 'Installment']).optional().default('Purchase'),
    createExpenditure: z.boolean().optional().default(true),
    installmentMonths: z.number().int().positive().max(120).optional(),
    installmentInterest: z.number().min(0).optional(),
    // Expenditure-specific fields
    transactionType: z.enum(['W', 'T', 'S', 'na']).optional().default('W'),
    bankAccountId: mongoIdSchema.optional(),
    toBankAccountId: mongoIdSchema.optional(),
    paymentMethod: z.enum(['Bank', 'Cash', 'Prepaid']).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.targetType === 'CreditCard' && !data.creditCardId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['creditCardId'],
        message: 'creditCardId is required when logging to a Credit Card',
      });
    }
    if (data.targetType === 'Expenditure' && data.transactionType === 'na') {
      if (!data.bankAccountId || !data.toBankAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['toBankAccountId'],
          message: 'Both source (bankAccountId) and destination (toBankAccountId) accounts are required for transfers',
        });
      }
    }
  });

module.exports = {
  receiveSmsSchema,
  listPendingSmsQuerySchema,
  approvePendingSmsSchema,
  pendingSmsParamsSchema: paramsIdSchema,
};
