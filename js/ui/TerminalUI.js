/**
 * TerminalUI — the "Simulation Boot Sequence" overlay (PRD §3.1).
 *
 * Renders typewriter system text and collects free-form operator input.
 * The LocalDialogueEngine supplies the questions and interprets the answers;
 * this class is purely presentation + input plumbing.
 */
export class TerminalUI {
  constructor() {
    this.root = document.getElementById('terminal');
    this.log = document.getElementById('terminal-log');
    this.input = document.getElementById('terminal-input');
    this.pendingResolve = null;

    this.input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const value = this.input.value.trim();
      if (!value || !this.pendingResolve) return;
      this.input.value = '';
      this.appendLine(`> ${value}`, 'user');
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      resolve(value);
    });
  }

  show() {
    this.root.classList.remove('hidden');
    this.input.focus();
  }

  hide() {
    this.root.classList.add('hidden');
  }

  appendLine(text, cls = 'sys') {
    const div = document.createElement('div');
    div.className = cls;
    div.textContent = text;
    this.log.appendChild(div);
    this.log.scrollTop = this.log.scrollHeight;
  }

  /**
   * Typewriter-print a system line; resolves when fully printed.
   * Wall-clock based (not per-character timers) so browser timer throttling
   * in background tabs merely chunks the animation instead of stalling it.
   */
  async typeLine(text, cls = 'sys', cps = 260) {
    const div = document.createElement('div');
    div.className = cls;
    this.log.appendChild(div);
    const start = performance.now();
    for (;;) {
      const n = Math.min(text.length, Math.floor(((performance.now() - start) / 1000) * cps));
      div.textContent = text.slice(0, n);
      this.log.scrollTop = this.log.scrollHeight;
      if (n >= text.length) return;
      await new Promise((r) => setTimeout(r, 24));
    }
  }

  /** Wait for the operator to type a response. */
  readInput() {
    this.input.focus();
    return new Promise((resolve) => {
      this.pendingResolve = resolve;
    });
  }
}
