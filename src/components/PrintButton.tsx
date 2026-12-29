'use client';

/** A plain button: the report prints through the browser's own dialog. */
export default function PrintButton() {
  return (
    <button type="button" className="ghost" onClick={() => window.print()}>
      Print / Save as PDF
    </button>
  );
}
