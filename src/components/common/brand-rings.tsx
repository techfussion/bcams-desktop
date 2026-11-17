/**
 * BCAMS Desktop — Brand Rings
 *
 * Faint concentric rings used as a quiet background motif on page surfaces.
 * Place inside a `relative overflow-hidden` parent. Decorative only.
 *
 *   <BrandRings />                                  top-right, on light backgrounds
 *   <BrandRings tone="dark" className="right-0 bottom-0 -scale-y-100" />  on slate panels
 */

import React from 'react';

interface BrandRingsProps {
    tone?: 'light' | 'dark';
    className?: string;
}

export function BrandRings({ tone = 'light', className = 'right-0 top-0' }: BrandRingsProps) {
    const stroke = tone === 'dark' ? '#ffffff' : '#334155';
    const opacity = tone === 'dark' ? 0.12 : 0.08;

    return (
        <svg
            aria-hidden="true"
            width="560"
            height="420"
            viewBox="0 0 560 420"
            fill="none"
            stroke={stroke}
            strokeOpacity={opacity}
            strokeWidth={1.5}
            className={`pointer-events-none absolute ${className}`}
        >
            {[120, 200, 280, 360, 440].map((r) => (
                <circle key={r} cx="550" cy="0" r={r} />
            ))}
        </svg>
    );
}

export default BrandRings;