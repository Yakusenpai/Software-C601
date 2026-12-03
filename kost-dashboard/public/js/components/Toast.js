(function (Kost) {
  'use strict';

  let toastContainer = null;

  function ensureContainer() {
    if (!toastContainer) {
      toastContainer = document.getElementById('toastContainer');
      if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.id = 'toastContainer';
        toastContainer.className = 'toast-container';
        toastContainer.setAttribute('aria-live', 'polite');
        toastContainer.setAttribute('aria-atomic', 'true');
        document.body.appendChild(toastContainer);
      }
    }
    return toastContainer;
  }

  Kost.Toast = {
    show(message, type = 'info', duration = 3500) {
      const container = ensureContainer();
      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;
      toast.setAttribute('role', type === 'err' ? 'alert' : 'status');

      const text = document.createElement('span');
      text.className = 'toast-msg';
      text.textContent = message;

      const btnClose = document.createElement('button');
      btnClose.type = 'button';
      btnClose.className = 'toast-close';
      btnClose.setAttribute('aria-label', 'Tutup notifikasi');
      btnClose.innerHTML = Kost.ICONS.close || '&times;';
      btnClose.onclick = () => dismiss();

      toast.appendChild(text);
      toast.appendChild(btnClose);
      container.appendChild(toast);

      // Trigger animation
      requestAnimationFrame(() => toast.classList.add('show'));

      let timer = null;
      if (duration > 0) {
        timer = setTimeout(dismiss, duration);
      }

      function dismiss() {
        if (timer) clearTimeout(timer);
        toast.classList.remove('show');
        toast.classList.add('hide');
        setTimeout(() => {
          if (toast.parentElement) toast.parentElement.removeChild(toast);
        }, 200);
      }

      return { dismiss };
    },

    ok(msg, duration) {
      return this.show(msg, 'ok', duration);
    },

    warn(msg, duration) {
      return this.show(msg, 'warn', duration);
    },

    err(msg, duration = 4500) {
      return this.show(msg, 'err', duration);
    },

    info(msg, duration) {
      return this.show(msg, 'info', duration);
    },
  };
})(window.Kost = window.Kost || {});
