// src/components/DenominationGrid.tsx
import React from 'react';
import { DENOMINATIONS, Denomination, NoteCounts } from '../types';
import { formatBDT, sumNotesAmount, sumNotesCount } from '../constants';

interface Props {
  notes: NoteCounts;
  onChange: (next: NoteCounts) => void;
  disabled?: boolean;
}

export const DenominationGrid: React.FC<Props> = ({ notes, onChange, disabled }) => {
  const handleNoteChange = (d: Denomination, raw: string) => {
    const cleaned = Math.max(0, Math.floor(Number(raw) || 0));
    onChange({ ...notes, [d]: cleaned });
  };

  return (
    <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#f9fafb' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <strong>10 BDT Note Denominations</strong>
        <span>
          Total Notes: <strong>{sumNotesCount(notes)}</strong> | Total Amount:{' '}
          <strong>{formatBDT(sumNotesAmount(notes))}</strong>
        </span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
          gap: 8,
        }}
      >
        {DENOMINATIONS.map((d) => {
          const count = notes[d] ?? 0;
          return (
            <div
              key={d}
              style={{
                border: '1px solid #e5e7eb',
                borderRadius: 4,
                padding: 8,
                background: '#ffffff',
              }}
            >
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                {d} BDT Notes
              </label>
              <input
                type="number"
                min={0}
                step={1}
                disabled={disabled}
                value={count}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => handleNoteChange(d, e.target.value)}
                style={{ width: '100%', padding: '6px 8px', boxSizing: 'border-box' }}
              />
              <div style={{ fontSize: 12, color: '#4b5563', marginTop: 4 }}>
                {formatBDT(d * count)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};