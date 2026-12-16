// backend/models/FractionalProperty.js
const mongoose = require('mongoose');
const Schema = mongoose.Schema;
const softDeletePlugin = require('../utils/softDeletePlugin');

const InstallmentSchema = new mongoose.Schema(
  {
    dueDate: {
      type: Date,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    amountInPiastres: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ['pending', 'paid', 'cancelled'],
      default: 'pending',
    },
    paidDate: {
      type: Date,
      default: null,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    linkedExpenditureId: {
      type: Schema.Types.ObjectId,
      ref: 'Expenditure',
      default: null,
    },
  },
  { timestamps: true }
);

const RentalPayoutSchema = new mongoose.Schema(
  {
    date: {
      type: Date,
      required: true,
    },
    grossAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    grossAmountInPiastres: {
      type: Number,
      required: true,
      min: 1,
    },
    fees: {
      type: Number,
      default: 0,
      min: 0,
    },
    feesInPiastres: {
      type: Number,
      default: 0,
      min: 0,
    },
    tax: {
      type: Number,
      default: 0,
      min: 0,
    },
    taxInPiastres: {
      type: Number,
      default: 0,
      min: 0,
    },
    netPayout: {
      type: Number,
      required: true,
      min: 0,
    },
    netPayoutInPiastres: {
      type: Number,
      required: true,
      min: 0,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    linkedExpenditureId: {
      type: Schema.Types.ObjectId,
      ref: 'Expenditure',
      default: null,
    },
  },
  { timestamps: true }
);

const ExitEventSchema = new mongoose.Schema(
  {
    exitType: {
      type: String,
      enum: ['share_sale', 'early_resale'],
      required: true,
    },
    date: {
      type: Date,
      required: true,
    },
    sharesSold: {
      type: Number,
      required: true,
      min: 0.0001,
    },
    pricePerShare: {
      type: Number,
      default: null,
      min: 0,
    },
    pricePerShareInPiastres: {
      type: Number,
      default: null,
      min: 0,
    },
    salePrice: {
      type: Number,
      required: true,
      min: 0,
    },
    salePriceInPiastres: {
      type: Number,
      required: true,
      min: 0,
    },
    fees: {
      type: Number,
      default: 0,
      min: 0,
    },
    feesInPiastres: {
      type: Number,
      default: 0,
      min: 0,
    },
    netProceeds: {
      type: Number,
      required: true,
    },
    netProceedsInPiastres: {
      type: Number,
      required: true,
    },
    costBasis: {
      type: Number,
      required: true,
    },
    costBasisInPiastres: {
      type: Number,
      required: true,
    },
    realizedPnL: {
      type: Number,
      required: true,
    },
    realizedPnLInPiastres: {
      type: Number,
      required: true,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    linkedExpenditureId: {
      type: Schema.Types.ObjectId,
      ref: 'Expenditure',
      default: null,
    },
  },
  { timestamps: true }
);

const PurchaseTrancheSchema = new mongoose.Schema(
  {
    date: {
      type: Date,
      required: true,
    },
    shares: {
      type: Number,
      required: true,
      min: 0.0001,
    },
    pricePerShare: {
      type: Number,
      required: true,
      min: 0,
    },
    pricePerShareInPiastres: {
      type: Number,
      required: true,
      min: 1,
    },
    fees: {
      type: Number,
      default: 0,
      min: 0,
    },
    feesInPiastres: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalCost: {
      type: Number,
      required: true,
      min: 0,
    },
    totalCostInPiastres: {
      type: Number,
      required: true,
      min: 1,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    linkedExpenditureId: {
      type: Schema.Types.ObjectId,
      ref: 'Expenditure',
      default: null,
    },
  },
  { timestamps: true }
);

const FractionalPropertySchema = new mongoose.Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    provider: {
      type: String,
      enum: ['SAFE_Madinet_Masr', 'Nawy_Shares'],
      required: true,
    },
    fundingType: {
      type: String,
      enum: ['fully_funded', 'installment'],
      required: true,
      default: 'fully_funded',
    },
    investmentOption: {
      type: String,
      enum: ['rented', 'off_plan'],
      default: 'rented',
    },
    propertyName: {
      type: String,
      required: [true, 'Property name is required'],
      trim: true,
      maxlength: [120, 'Property name cannot exceed 120 characters'],
    },
    developer: {
      type: String,
      trim: true,
      maxlength: [100, 'Developer name cannot exceed 100 characters'],
      default: '',
    },
    location: {
      type: String,
      trim: true,
      maxlength: [150, 'Location cannot exceed 150 characters'],
      default: '',
    },
    totalShares: {
      type: Number,
      required: true,
      min: [0.0001, 'Total shares must be greater than zero'],
    },
    unitPurchasePrice: {
      type: Number,
      required: true,
      min: 0,
    },
    unitPurchasePriceInPiastres: {
      type: Number,
      required: true,
      min: 0,
    },
    currentUnitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    currentUnitPriceInPiastres: {
      type: Number,
      required: true,
      min: 0,
    },
    propertyTotalPrice: {
      type: Number,
      default: null,
      min: 0,
    },
    propertyTotalPriceInPiastres: {
      type: Number,
      default: null,
      min: 0,
    },
    propertyTotalShares: {
      type: Number,
      default: null,
      min: 1,
    },
    estAnnualCapitalIncreasePct: {
      type: Number,
      default: null,
      min: 0,
      max: 200,
    },
    avgAnnualRentalReturnPct: {
      type: Number,
      default: null,
      min: 0,
      max: 200,
    },
    purchaseDate: {
      type: Date,
      required: true,
    },
    downPayment: {
      type: Number,
      default: 0,
      min: 0,
    },
    downPaymentInPiastres: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalContractPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    totalContractPriceInPiastres: {
      type: Number,
      required: true,
      min: 0,
    },
    installments: {
      type: [InstallmentSchema],
      default: [],
    },
    rentalPayouts: {
      type: [RentalPayoutSchema],
      default: [],
    },
    purchases: {
      type: [PurchaseTrancheSchema],
      default: [],
    },
    exits: {
      type: [ExitEventSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'partially_exited', 'exited'],
      default: 'active',
    },
    linkedInitialExpenditureId: {
      type: Schema.Types.ObjectId,
      ref: 'Expenditure',
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [1000, 'Notes cannot exceed 1000 characters'],
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

FractionalPropertySchema.plugin(softDeletePlugin);
FractionalPropertySchema.index({ user: 1, deletedAt: 1, provider: 1, status: 1 });

module.exports = mongoose.model('FractionalProperty', FractionalPropertySchema);
