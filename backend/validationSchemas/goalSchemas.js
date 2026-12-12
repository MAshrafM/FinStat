// backend/validationSchemas/goalSchemas.js
const { z } = require('zod');

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

const goalParamsSchema = z.object({
  id: z.string().regex(objectIdRegex, 'Invalid goal ID format'),
});

const createGoalSchema = z.object({
  name: z.string().trim().min(1, 'Goal name is required').max(100, 'Goal name cannot exceed 100 characters'),
  category: z.string().trim().max(60, 'Goal category cannot exceed 60 characters').optional().default('Emergency Fund'),
  targetAmount: z.coerce.number().min(1, 'Target amount must be at least 1'),
  currentAmount: z.coerce.number().min(0, 'Current amount cannot be negative').optional().default(0),
  targetDate: z
    .union([z.string().trim().min(1), z.date(), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined || val === null || val === '') return null;
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? 'INVALID_DATE' : d;
    })
    .refine((val) => val !== 'INVALID_DATE', { message: 'Invalid target date' }),
  status: z.enum(['active', 'completed', 'archived']).optional(),
  notes: z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional().default(''),
});

const updateGoalSchema = z
  .object({
    name: z.string().trim().min(1, 'Goal name cannot be empty').max(100).optional(),
    category: z.string().trim().max(60).optional(),
    targetAmount: z.coerce.number().min(1, 'Target amount must be at least 1').optional(),
    currentAmount: z.coerce.number().min(0, 'Current amount cannot be negative').optional(),
    targetDate: z
      .union([z.string().trim(), z.date(), z.null()])
      .optional()
      .transform((val) => {
        if (val === undefined) return undefined;
        if (val === null || val === '') return null;
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? 'INVALID_DATE' : d;
      })
      .refine((val) => val !== 'INVALID_DATE', { message: 'Invalid target date' }),
    status: z.enum(['active', 'completed', 'archived']).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update a goal',
  });

const contributeGoalSchema = z.object({
  amount: z.coerce.number().positive('Contribution amount must be greater than zero'),
});

const upcomingNotificationsQuerySchema = z.object({
  days: z.coerce.number().int().min(1, 'days must be between 1 and 30').max(30, 'days must be between 1 and 30').optional().default(7),
});

module.exports = {
  goalParamsSchema,
  createGoalSchema,
  updateGoalSchema,
  contributeGoalSchema,
  upcomingNotificationsQuerySchema,
};
