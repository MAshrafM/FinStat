// frontend/src/pages/trades/TradeForm.js
import React, { useState, useEffect } from 'react';
import { formatCurrency } from '../../utils/formatters';
import { useData } from '../../context/DataContext';
import { useToast } from '../../context/ToastContext';
import AccountSelector from '../../components/common/AccountSelector';
import useSubmitGuard from '../../hooks/useSubmitGuard';
import './Trades.css';

export const PRESET_BROKERS = [
    'Thndr',
    'EFG Hermes',
    'EFG',
    'Mubasher',
    'CI Capital',
    'Beltone',
    'Arabeya Online',
    'Telda',
];

const TradeForm = ({ initialData = {}, onFormSubmit, isEdit = false }) => {
    const { isSubmitting, runWithGuard } = useSubmitGuard();
    const { openPosData, tradesData } = useData();
    const { showToast, addToast } = useToast();
    const notify = showToast || addToast;
    const [selectedBrokerOption, setSelectedBrokerOption] = useState(() => {
        const b = initialData?.broker || 'Thndr';
        return PRESET_BROKERS.includes(b) ? b : 'Other';
    });
    const [customBroker, setCustomBroker] = useState(() => {
        const b = initialData?.broker || '';
        return PRESET_BROKERS.includes(b) ? '' : b;
    });

    const [formData, setFormData] = useState({
        date: initialData?.date ? new Date(initialData.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
        broker: initialData?.broker || 'Thndr',
        type: initialData?.type || 'Buy',
        stockCode: initialData?.stockCode || '',
        shares: initialData?.shares !== undefined ? String(initialData.shares) : '',
        price: initialData?.price !== undefined ? String(initialData.price) : '',
        fees: initialData?.fees !== undefined ? String(initialData.fees) : '',
        totalValue: initialData?.totalValue || 0,
        iteration: initialData?.iteration || '',
    });

    // Cash Dividend calculator state (kept local so strict trade payload stays clean)
    const [dividendManualTicker, setDividendManualTicker] = useState(Boolean(isEdit));
    const [dividendEligibleShares, setDividendEligibleShares] = useState('');
    const [dividendPerShare, setDividendPerShare] = useState(() =>
        initialData?.type === 'Dividend' && Number(initialData?.price) > 0 ? String(initialData.price) : ''
    );
    const [dividendFeeMode, setDividendFeeMode] = useState('percent'); // 'percent' | 'amount'
    const [dividendFeeInput, setDividendFeeInput] = useState(() =>
        initialData?.type === 'Dividend' && Number(initialData?.fees) > 0 ? String(initialData.fees) : ''
    );
    const [dividendDirty, setDividendDirty] = useState(false);

    // Get stock info for selected stock code (filtered by broker)
    const getSelectedStockInfo = (stockCode) => {
        if (!stockCode || !openPosData) return null;

        return openPosData.find(position =>
            position._id.stockCode === stockCode &&
            position._id.broker === formData.broker
        );
    };

    const selectedStockInfo = getSelectedStockInfo(formData.stockCode);
    const brokerOpenPositions = (openPosData || []).filter(
        position => position._id.broker === formData.broker && parseFloat(position.currentShares || 0) > 0
    );

    useEffect(() => {
        if (initialData && Object.keys(initialData).length > 0) {
            const b = initialData.broker || 'Thndr';
            const isPreset = PRESET_BROKERS.includes(b);
            setSelectedBrokerOption(isPreset ? b : 'Other');
            setCustomBroker(isPreset ? '' : b);
            setFormData(prev => ({
                ...prev,
                date: initialData.date ? new Date(initialData.date).toISOString().split('T')[0] : prev.date,
                broker: b,
                type: initialData.type || prev.type || 'Buy',
                stockCode: initialData.stockCode !== undefined ? initialData.stockCode : prev.stockCode,
                shares: initialData.shares !== undefined ? String(initialData.shares) : prev.shares,
                price: initialData.price !== undefined ? String(initialData.price) : prev.price,
                fees: initialData.fees !== undefined ? String(initialData.fees) : prev.fees,
                totalValue: initialData.totalValue !== undefined ? initialData.totalValue : prev.totalValue,
                iteration: initialData.iteration !== undefined ? initialData.iteration : prev.iteration,
            }));
        }
    }, [initialData]);

    // Effect to auto-calculate iteration for new Buy trades
    useEffect(() => {
        if (isEdit) return; // Only auto-fill for new trades

        if (formData.type === 'Buy' && formData.stockCode) {
            // Check if we currently hold this stock
            const existingPosition = openPosData?.find(position =>
                position._id.stockCode === formData.stockCode &&
                position._id.broker === formData.broker &&
                parseFloat(position.currentShares || 0) > 0
            );

            if (existingPosition) {
                // We currently own it, buy in the same iteration
                setFormData(prev => ({ ...prev, iteration: existingPosition._id.iteration }));
            } else {
                // We don't own it, check past trades
                const pastTrades = tradesData?.filter(t =>
                    t.stockCode === formData.stockCode &&
                    t.broker === formData.broker
                );

                if (pastTrades && pastTrades.length > 0) {
                    // Find the max iteration from past trades
                    const maxIteration = Math.max(...pastTrades.map(t => parseInt(t.iteration, 10) || 1));
                    setFormData(prev => ({ ...prev, iteration: maxIteration + 1 }));
                } else {
                    // Never traded before, start at 1
                    setFormData(prev => ({ ...prev, iteration: 1 }));
                }
            }
        }
    }, [formData.type, formData.stockCode, formData.broker, isEdit, openPosData, tradesData]);

    // Effect to auto-calculate totalValue for Buy/Sell trades
    useEffect(() => {
        if (['Buy', 'Sell'].includes(formData.type)) {
            const numShares = parseFloat(formData.shares) || 0;
            const numPrice = parseFloat(formData.price) || 0;
            const numFees = parseFloat(formData.fees) || 0;

            const newTotalValue = formData.type === 'Buy'
                ? (numShares * numPrice) + numFees
                : (numShares * numPrice) - numFees;

            setFormData(prev => ({ ...prev, totalValue: newTotalValue }));
        }
    }, [formData.type, formData.shares, formData.price, formData.fees]);

    // Auto-fill eligible shares & iteration when a held position is chosen for Cash Dividend
    useEffect(() => {
        if (formData.type !== 'Dividend' || isEdit) return;
        if (selectedStockInfo) {
            setDividendEligibleShares(String(parseFloat(selectedStockInfo.currentShares || 0)));
            setFormData(prev => ({
                ...prev,
                iteration: selectedStockInfo._id.iteration,
            }));
        }
    }, [formData.type, formData.stockCode, formData.broker, isEdit, selectedStockInfo]);

    // Auto-calculate gross dividend, fee/tax amount, and net broker wallet credit for Cash Dividend
    const dividendCalc = (() => {
        const eligible = parseFloat(dividendEligibleShares) || 0;
        const dps = parseFloat(dividendPerShare) || 0;
        const gross = Number((eligible * dps).toFixed(2));
        const feeRaw = parseFloat(dividendFeeInput) || 0;
        const feeAmount =
            dividendFeeMode === 'percent'
                ? Number(((gross * feeRaw) / 100).toFixed(2))
                : Number(feeRaw.toFixed(2));
        const net = Number(Math.max(0, gross - feeAmount).toFixed(2));
        return { eligible, dps, gross, feeRaw, feeAmount, net };
    })();

    useEffect(() => {
        if (formData.type !== 'Dividend') return;
        if (isEdit && !dividendDirty) return;
        setFormData(prev => ({
            ...prev,
            shares: '0',
            price: dividendPerShare !== '' ? String(dividendCalc.dps) : '0',
            fees: String(dividendCalc.feeAmount),
            totalValue: dividendCalc.net,
        }));
    }, [
        formData.type,
        isEdit,
        dividendDirty,
        dividendPerShare,
        dividendCalc.dps,
        dividendCalc.feeAmount,
        dividendCalc.net,
    ]);

    const handleChange = (e) => {
        const { name, value } = e.target;

        // If changing transaction type or broker on position-bound types, clear stockCode
        if (name === 'type' || (name === 'broker' && ['Sell', 'Dividend'].includes(formData.type))) {
            setFormData(prev => ({ ...prev, [name]: value, stockCode: '' }));
            if (name === 'type' && value === 'Dividend') {
                setDividendEligibleShares('');
                setDividendPerShare('');
                setDividendFeeMode('percent');
                setDividendFeeInput('');
                setDividendManualTicker(false);
                setDividendDirty(true);
            }
        } else {
            setFormData(prev => ({ ...prev, [name]: value }));
        }
    };

    const handleCashChange = (e) => {
        // For cash transactions, the entered value is the totalValue
        setFormData(prev => ({ ...prev, totalValue: e.target.value }));
    };

    const isStockTrade = ['Buy', 'Sell', 'Dividend', 'Split'].includes(formData.type);
    const isCashTrade = ['TopUp', 'Withdraw'].includes(formData.type);
    const isSellTransaction = formData.type === 'Sell';
    const isDividendTransaction = formData.type === 'Dividend';

    const handleBrokerDropdownChange = (e) => {
        const value = e.target.value;
        setSelectedBrokerOption(value);
        if (value === 'Other') {
            setFormData(prev => ({ ...prev, broker: customBroker.trim() }));
        } else {
            setFormData(prev => ({ ...prev, broker: value }));
        }
    };

    const handleCustomBrokerChange = (e) => {
        const value = e.target.value.slice(0, 50);
        setCustomBroker(value);
        setFormData(prev => ({ ...prev, broker: value.trim() }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        const resolvedBroker = (selectedBrokerOption === 'Other' ? customBroker : formData.broker).trim();
        if (!resolvedBroker) {
            if (notify) notify('Please select or specify a valid broker name.', 'error');
            return;
        }

        // Validation for sell transactions
        if (formData.type === 'Sell' && !isEdit) {
            const sharesToSell = parseFloat(formData.shares) || 0;
            const availableShares = selectedStockInfo ? parseFloat(selectedStockInfo.currentShares) || 0 : 0;

            if (sharesToSell > availableShares) {
                if (notify) notify(`Cannot sell ${sharesToSell} shares. You only have ${availableShares} shares available.`, 'error');
                return;
            }
        }

        if (isDividendTransaction && (!isEdit || dividendDirty)) {
            if (dividendCalc.eligible <= 0 || dividendCalc.dps <= 0) {
                if (notify) notify('Please enter eligible shares and a positive dividend per share.', 'error');
                return;
            }
            if (dividendCalc.feeAmount > dividendCalc.gross) {
                if (notify) notify('Dividend fees/tax cannot exceed the gross dividend amount.', 'error');
                return;
            }
        }

        const payload = {
            ...formData,
            broker: resolvedBroker,
            shares: isDividendTransaction && (!isEdit || dividendDirty) ? 0 : (parseFloat(formData.shares) || 0),
            price: parseFloat(formData.price) || 0,
            fees: parseFloat(formData.fees) || 0,
            totalValue: parseFloat(formData.totalValue) || 0,
            iteration: isStockTrade && formData.iteration !== '' && formData.iteration !== undefined ? parseInt(formData.iteration, 10) : undefined,
        };

        if (isCashTrade) {
            delete payload.stockCode;
            delete payload.iteration;
            delete payload.shares;
            delete payload.price;
            if (formData.type === 'TopUp') {
                payload.sourceAccount = formData.sourceAccount || 'Bank';
            } else if (formData.type === 'Withdraw') {
                payload.destinationAccount = formData.destinationAccount || 'Bank';
            }
        }

        await runWithGuard(async ({ idempotencyKey }) => {
            await onFormSubmit(payload, { headers: { 'Idempotency-Key': idempotencyKey } });
        });
    };

    return (
        <form onSubmit={handleSubmit} className="standard-form">
            <div className="form-group">
                <label htmlFor="trade-date">Date</label>
                <input id="trade-date" type="date" name="date" value={formData.date} onChange={handleChange} required />
            </div>
            <div className="form-group">
                <label htmlFor="trade-broker">Broker</label>
                <select
                    id="trade-broker"
                    name="brokerSelect"
                    value={selectedBrokerOption}
                    onChange={handleBrokerDropdownChange}
                >
                    {PRESET_BROKERS.map(b => (
                        <option key={b} value={b}>{b}</option>
                    ))}
                    <option value="Other">Other (Custom Broker)</option>
                </select>
            </div>
            {selectedBrokerOption === 'Other' && (
                <div className="form-group">
                    <label htmlFor="trade-custom-broker">Custom Broker Name</label>
                    <input
                        id="trade-custom-broker"
                        type="text"
                        name="customBroker"
                        placeholder="e.g., Interactive Brokers, QNB Finansbank"
                        value={customBroker}
                        onChange={handleCustomBrokerChange}
                        maxLength={50}
                        required
                    />
                </div>
            )}
            <div className="form-group">
                <label htmlFor="trade-type">Transaction Type</label>
                <select id="trade-type" name="type" value={formData.type} onChange={handleChange}>
                    <option value="Buy">Buy</option>
                    <option value="Sell">Sell</option>
                    <option value="TopUp">Top-up (Cash Deposit)</option>
                    <option value="Withdraw">Withdraw (Cash)</option>
                    <option value="Dividend">Dividend (Cash)</option>
                    {isEdit && formData.type === 'Split' && (
                        <option value="Split">Stock Split (Legacy)</option>
                    )}
                </select>
            </div>

            {formData.type === 'TopUp' && (
                <AccountSelector
                    direction="source"
                    value={formData.sourceAccount || 'Bank'}
                    onChange={handleChange}
                    name="sourceAccount"
                    label="Paid From (Source Account)"
                />
            )}
            {formData.type === 'Withdraw' && (
                <AccountSelector
                    direction="destination"
                    value={formData.destinationAccount || 'Bank'}
                    onChange={handleChange}
                    name="destinationAccount"
                    label="Deposit To (Destination Account)"
                />
            )}

            {isStockTrade && ((!isSellTransaction && !isDividendTransaction) || isEdit || (isDividendTransaction && dividendManualTicker)) && (
                <div className="form-group">
                    <label htmlFor="trade-stock-code">Stock Code</label>
                    <input id="trade-stock-code" type="text" name="stockCode" placeholder="e.g., AAPL, COMI.CA" value={formData.stockCode} onChange={handleChange} required />
                </div>
            )}

            {isDividendTransaction && !isEdit && (
                <div className="form-group">
                    {!dividendManualTicker ? (
                        <>
                            <label htmlFor="trade-div-stock">Select Held Position</label>
                            <select
                                id="trade-div-stock"
                                name="stockCode"
                                value={formData.stockCode}
                                onChange={handleChange}
                                required
                            >
                                <option value="">-- Select a stock position --</option>
                                {brokerOpenPositions.map(position => (
                                    <option
                                        key={`${position._id.stockCode}-${position._id.iteration}`}
                                        value={position._id.stockCode}
                                    >
                                        {position._id.stockCode} ({parseFloat(position.currentShares || 0).toLocaleString()} shares held · Iteration {position._id.iteration})
                                    </option>
                                ))}
                            </select>
                        </>
                    ) : null}

                    <div className="form-field-hint">
                        <button
                            type="button"
                            className="trade-link-btn"
                            onClick={() => {
                                setDividendManualTicker(prev => !prev);
                                setFormData(prev => ({ ...prev, stockCode: '' }));
                                setDividendEligibleShares('');
                            }}
                        >
                            {dividendManualTicker
                                ? 'Choose from currently held positions instead'
                                : 'Stock not listed (e.g. closed after ex-dividend date)? Enter ticker manually'}
                        </button>
                    </div>

                    {selectedStockInfo && (
                        <div className="trade-stock-info" data-testid="dividend-position-info">
                            <div><strong>Stock:</strong> {selectedStockInfo._id.stockCode}</div>
                            <div><strong>Current Shares Held:</strong> <span className="fs-num">{parseFloat(selectedStockInfo.currentShares || 0).toLocaleString()}</span></div>
                            <div><strong>Current Iteration:</strong> <span className="fs-num">{selectedStockInfo._id.iteration}</span></div>
                            <div><strong>Average Price:</strong> <span className="fs-num fs-privacy-mask">{formatCurrency(selectedStockInfo.avgPrice)}</span></div>
                        </div>
                    )}
                </div>
            )}

            {isSellTransaction && !isEdit && (
                <div className="form-group">
                    <label htmlFor="trade-sell-stock">Select Stock to Sell</label>
                    <select id="trade-sell-stock" name="stockCode" value={formData.stockCode} onChange={handleChange} required>
                        <option value="">-- Select a stock --</option>
                        {openPosData && openPosData
                            .filter(position => position._id.broker === formData.broker)
                            .map(position => (
                                <option key={`${position._id.stockCode}-${position._id.iteration}`} value={position._id.stockCode}>
                                    {position._id.stockCode} ({parseFloat(position.currentShares || 0).toLocaleString()} shares available - Iteration {position._id.iteration})
                                </option>
                            ))}
                    </select>

                    {selectedStockInfo && (
                        <div className="trade-stock-info">
                            <div><strong>Stock:</strong> {selectedStockInfo._id.stockCode}</div>
                            <div><strong>Current Shares:</strong> {parseFloat(selectedStockInfo.currentShares || 0).toLocaleString()}</div>
                            <div><strong>Current Iteration:</strong> {selectedStockInfo._id.iteration}</div>
                            <div><strong>Average Price:</strong> {formatCurrency(selectedStockInfo.avgPrice)}</div>
                            {selectedStockInfo.targetSell && (
                                <div><strong>Target Sell:</strong> {formatCurrency(selectedStockInfo.targetSell)}</div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {isCashTrade && (
                <div className="form-group">
                    <label htmlFor="trade-amount">Amount</label>
                    <input id="trade-amount" type="number" step="0.01" name="totalValue" placeholder="Enter cash amount" value={formData.totalValue} onChange={handleCashChange} required />
                </div>
            )}

            {isDividendTransaction && (
                <div className="trade-dividend-panel" data-testid="cash-dividend-calculator">
                    <div className="form-field-hint trade-dividend-ca-note">
                        Receiving bonus / stock dividend shares instead of cash? Use the{' '}
                        <a href="/corporate-actions/wizard" className="trade-inline-link">
                            Corporate Action Wizard (Bonus Issue)
                        </a>.
                    </div>

                    <div className="form-group">
                        <label htmlFor="trade-div-eligible-shares">Eligible Shares Held</label>
                        <input
                            id="trade-div-eligible-shares"
                            type="number"
                            step="any"
                            min="0.0001"
                            placeholder="Number of shares eligible for dividend"
                            value={dividendEligibleShares}
                            onChange={(e) => {
                                setDividendEligibleShares(e.target.value);
                                setDividendDirty(true);
                            }}
                            required={!isEdit || dividendDirty}
                        />
                    </div>

                    <div className="form-group">
                        <label htmlFor="trade-div-per-share">Dividend per Share (EGP)</label>
                        <input
                            id="trade-div-per-share"
                            type="number"
                            step="any"
                            min="0.0001"
                            placeholder="e.g., 1.25"
                            value={dividendPerShare}
                            onChange={(e) => {
                                setDividendPerShare(e.target.value);
                                setDividendDirty(true);
                            }}
                            required={!isEdit || dividendDirty}
                        />
                    </div>

                    <div className="form-group">
                        <div className="trade-fee-header">
                            <label htmlFor="trade-div-fee">Fees / Withholding Tax</label>
                            <div className="trade-fee-mode-toggle" role="group" aria-label="Dividend fee mode">
                                <button
                                    type="button"
                                    className={`fs-btn ${dividendFeeMode === 'percent' ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
                                    aria-pressed={dividendFeeMode === 'percent'}
                                    onClick={() => {
                                        setDividendFeeMode('percent');
                                        setDividendDirty(true);
                                    }}
                                >
                                    % Percent
                                </button>
                                <button
                                    type="button"
                                    className={`fs-btn ${dividendFeeMode === 'amount' ? 'fs-btn-primary' : 'fs-btn-secondary'}`}
                                    aria-pressed={dividendFeeMode === 'amount'}
                                    onClick={() => {
                                        setDividendFeeMode('amount');
                                        setDividendDirty(true);
                                    }}
                                >
                                    EGP Amount
                                </button>
                            </div>
                        </div>
                        <input
                            id="trade-div-fee"
                            type="number"
                            step="any"
                            min="0"
                            placeholder={dividendFeeMode === 'percent' ? 'e.g., 5 or 10 (%)' : 'e.g., 25.00 (EGP)'}
                            value={dividendFeeInput}
                            onChange={(e) => {
                                setDividendFeeInput(e.target.value);
                                setDividendDirty(true);
                            }}
                        />
                    </div>

                    <div className="trade-dividend-summary" data-testid="dividend-calc-summary">
                        <div className="trade-dividend-summary-row">
                            <span>Gross Dividend</span>
                            <span className="fs-num fs-privacy-mask">{formatCurrency(dividendCalc.gross)}</span>
                        </div>
                        <div className="trade-dividend-summary-row">
                            <span>
                                Fees / Tax Deducted
                                {dividendFeeMode === 'percent' && dividendCalc.feeRaw > 0 ? ` (${dividendCalc.feeRaw}%)` : ''}
                            </span>
                            <span className="fs-num fs-privacy-mask">-{formatCurrency(dividendCalc.feeAmount)}</span>
                        </div>
                        <div className="trade-dividend-summary-row trade-dividend-summary-net">
                            <span>Net Added to {formData.broker} Wallet</span>
                            <strong className="fs-num fs-privacy-mask" data-testid="dividend-net-wallet">
                                {formatCurrency(dividendCalc.net)}
                            </strong>
                        </div>
                    </div>
                </div>
            )}

            {formData.type === 'Split' && (
                <div className="form-group">
                    <label htmlFor="trade-split-ratio">Split Ratio (e.g. 2 for 2:1 Split)</label>
                    <input
                        id="trade-split-ratio"
                        type="number"
                        step="any"
                        min="0.0001"
                        name="splitRatio"
                        placeholder="e.g. 2 for 2:1 split"
                        value={formData.splitRatio || ''}
                        onChange={handleChange}
                        required
                    />
                </div>
            )}

            {['Buy', 'Sell'].includes(formData.type) && (
                <>
                    <div className="form-group">
                        <label htmlFor="trade-shares">Shares</label>
                        <input
                            id="trade-shares"
                            type="number"
                            step="any"
                            name="shares"
                            value={formData.shares}
                            onChange={handleChange}
                            required
                            max={isSellTransaction && !isEdit && selectedStockInfo ? selectedStockInfo.currentShares : undefined}
                            placeholder={isSellTransaction && !isEdit && selectedStockInfo ? `Max: ${selectedStockInfo.currentShares}` : ''}
                        />
                        {isSellTransaction && !isEdit && selectedStockInfo && parseFloat(formData.shares) > parseFloat(selectedStockInfo.currentShares) && (
                            <div className="form-field-error stock-info-warning">
                                ⚠️ Cannot sell more than {selectedStockInfo.currentShares} shares
                            </div>
                        )}
                        {isSellTransaction && isEdit && selectedStockInfo && (
                            <div className="form-field-hint">
                                Available in portfolio: ~{selectedStockInfo.currentShares} shares (adjusted by splits)
                            </div>
                        )}
                    </div>
                    <div className="form-group">
                        <label htmlFor="trade-price">Price per Share</label>
                        <input id="trade-price" type="number" step="any" name="price" value={formData.price} onChange={handleChange} required />
                    </div>
                </>
            )}

            {!isDividendTransaction && (
                <div className="form-group">
                    <label htmlFor="trade-fees">Fees</label>
                    <input id="trade-fees" type="number" step="any" name="fees" value={formData.fees} onChange={handleChange} />
                </div>
            )}
            {isStockTrade && (
                <div className="form-group">
                    <label htmlFor="trade-iteration">Iteration</label>
                    <input id="trade-iteration" type="number" name="iteration" value={formData.iteration} onChange={handleChange} required />
                </div>
            )}

            <div className="form-group">
                <label htmlFor="trade-total-value">Total Value</label>
                <input
                    id="trade-total-value"
                    type="text"
                    value={formatCurrency(formData.totalValue)}
                    readOnly
                    disabled
                    className="total-display"
                />
            </div>

            <button type="submit" className="fs-btn fs-btn-primary action-button" disabled={isSubmitting}>
                {isSubmitting ? 'Saving...' : `${isEdit ? 'Update' : 'Create'} Trade`}
            </button>
        </form>
    );
};

export default TradeForm;
