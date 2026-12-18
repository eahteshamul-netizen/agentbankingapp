import React from 'react';

interface TopBarHeaderProps {
  outletName: string;
  bankName: string;
}

export const TopBarHeader: React.FC<TopBarHeaderProps> = ({ outletName, bankName }) => {
  return (
    <header
      className="no-print"
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        padding: '12px 20px',
        background: '#ffffff',
        borderBottom: '2px solid #cbd5e1',
        gap: 16,
      }}
    >
      <div style={{ fontSize: '1.65rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.2 }}>
        {outletName}
      </div>
      <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#1e3a8a', lineHeight: 1.2 }}>
        {bankName}
      </div>
    </header>
  );
};