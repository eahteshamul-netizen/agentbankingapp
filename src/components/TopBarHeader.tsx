// src/components/TopBarHeader.tsx
import React from 'react';

interface Props {
  outletName: string;
  bankName: string;
}

export const TopBarHeader: React.FC<Props> = ({ outletName, bankName }) => {
  return (
    <header
      style={{
        padding: '12px 18px',
        borderBottom: '1px solid #d1d5db',
        background: '#ffffff',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}
    >
      <strong style={{ fontSize: '1.15rem', color: '#111827' }}>{outletName}</strong>
      <span style={{ fontSize: '1.05rem', fontWeight: 600, color: '#1f2937' }}>{bankName}</span>
    </header>
  );
};