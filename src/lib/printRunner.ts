// src/lib/printRunner.ts
export function triggerPrint(mode: 'a5' | 'a4') {
  document.body.classList.remove('print-mode-a5', 'print-mode-a4');
  document.body.classList.add(mode === 'a5' ? 'print-mode-a5' : 'print-mode-a4');
  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.classList.remove('print-mode-a5', 'print-mode-a4');
    }, 300);
  }, 50);
}