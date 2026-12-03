(function (Kost) {
  'use strict';

  let modalOverlay = null;
  let activeResolve = null;
  let previousActiveElement = null;

  function ensureOverlay() {
    if (!modalOverlay) {
      modalOverlay = document.getElementById('modalOverlay');
      if (!modalOverlay) {
        modalOverlay = document.createElement('div');
        modalOverlay.id = 'modalOverlay';
        modalOverlay.className = 'modal-overlay';
        modalOverlay.setAttribute('role', 'dialog');
        modalOverlay.setAttribute('aria-modal', 'true');
        document.body.appendChild(modalOverlay);
      }
    }
    return modalOverlay;
  }

  function closeModal(result) {
    if (!modalOverlay) return;
    modalOverlay.classList.remove('show');
    setTimeout(() => {
      modalOverlay.innerHTML = '';
      if (previousActiveElement && typeof previousActiveElement.focus === 'function') {
        previousActiveElement.focus();
      }
      if (activeResolve) {
        activeResolve(result);
        activeResolve = null;
      }
    }, 150);
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && modalOverlay && modalOverlay.classList.contains('show')) {
      e.preventDefault();
      closeModal(null);
    }
  });

  Kost.Modal = {
    // Replaces browser confirm()
    confirm({ title = 'Konfirmasi', message, confirmText = 'Lanjutkan', cancelText = 'Batal', confirmCls = 'pri' }) {
      previousActiveElement = document.activeElement;
      const overlay = ensureOverlay();
      return new Promise(resolve => {
        activeResolve = resolve;
        overlay.innerHTML = `
          <div class="modal-card" role="document">
            <div class="modal-head">
              <h3 id="modalTitle">${Kost.esc(title)}</h3>
              <button type="button" class="modal-close" aria-label="Tutup modal" id="modalCloseBtn">&times;</button>
            </div>
            <div class="modal-body">
              <p id="modalDesc">${message}</p>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn" id="modalCancelBtn">${Kost.esc(cancelText)}</button>
              <button type="button" class="btn ${Kost.esc(confirmCls)}" id="modalConfirmBtn">${Kost.esc(confirmText)}</button>
            </div>
          </div>
        `;
        overlay.setAttribute('aria-labelledby', 'modalTitle');
        overlay.setAttribute('aria-describedby', 'modalDesc');

        const confirmBtn = overlay.querySelector('#modalConfirmBtn');
        const cancelBtn = overlay.querySelector('#modalCancelBtn');
        const closeBtn = overlay.querySelector('#modalCloseBtn');

        confirmBtn.onclick = () => closeModal(true);
        cancelBtn.onclick = () => closeModal(false);
        closeBtn.onclick = () => closeModal(false);
        overlay.onclick = e => {
          if (e.target === overlay) closeModal(false);
        };

        requestAnimationFrame(() => {
          overlay.classList.add('show');
          confirmBtn.focus();
        });
      });
    },

    // Replaces browser prompt() with single or multi-field form modal
    prompt({ title = 'Input', message = '', fields = [], confirmText = 'Simpan', cancelText = 'Batal' }) {
      previousActiveElement = document.activeElement;
      const overlay = ensureOverlay();
      return new Promise(resolve => {
        activeResolve = resolve;
        const fieldsHtml = fields.map(f => `
          <div class="form-field">
            <label for="${Kost.esc(f.id)}">${Kost.esc(f.label)}</label>
            <input id="${Kost.esc(f.id)}" type="${f.type || 'text'}" value="${Kost.esc(f.value || '')}"
              placeholder="${Kost.esc(f.placeholder || '')}" ${f.required ? 'required' : ''} class="${f.cls || ''}">
            ${f.hint ? `<span class="field-hint">${Kost.esc(f.hint)}</span>` : ''}
          </div>
        `).join('');

        overlay.innerHTML = `
          <div class="modal-card" role="document">
            <form id="modalForm">
              <div class="modal-head">
                <h3 id="modalTitle">${Kost.esc(title)}</h3>
                <button type="button" class="modal-close" aria-label="Tutup modal" id="modalCloseBtn">&times;</button>
              </div>
              <div class="modal-body">
                ${message ? `<p class="modal-intro">${message}</p>` : ''}
                <div class="modal-fields">
                  ${fieldsHtml}
                </div>
                <div class="err" id="modalErr"></div>
              </div>
              <div class="modal-actions">
                <button type="button" class="btn" id="modalCancelBtn">${Kost.esc(cancelText)}</button>
                <button type="submit" class="btn pri" id="modalConfirmBtn">${Kost.esc(confirmText)}</button>
              </div>
            </form>
          </div>
        `;
        overlay.setAttribute('aria-labelledby', 'modalTitle');

        const form = overlay.querySelector('#modalForm');
        const cancelBtn = overlay.querySelector('#modalCancelBtn');
        const closeBtn = overlay.querySelector('#modalCloseBtn');

        form.onsubmit = e => {
          e.preventDefault();
          const values = {};
          for (const f of fields) {
            const input = overlay.querySelector('#' + f.id);
            if (f.required && (!input || !input.value.trim())) {
              overlay.querySelector('#modalErr').textContent = `${f.label} wajib diisi.`;
              input?.focus();
              return;
            }
            values[f.id] = input ? input.value.trim() : '';
          }
          closeModal(values);
        };

        cancelBtn.onclick = () => closeModal(null);
        closeBtn.onclick = () => closeModal(null);
        overlay.onclick = e => {
          if (e.target === overlay) closeModal(null);
        };

        requestAnimationFrame(() => {
          overlay.classList.add('show');
          const firstInput = overlay.querySelector('input');
          if (firstInput) {
            firstInput.focus();
            if (firstInput.select) firstInput.select();
          }
        });
      });
    },

    // Replaces browser alert()
    alert({ title = 'Pemberitahuan', message, confirmText = 'Tutup' }) {
      previousActiveElement = document.activeElement;
      const overlay = ensureOverlay();
      return new Promise(resolve => {
        activeResolve = resolve;
        overlay.innerHTML = `
          <div class="modal-card" role="document">
            <div class="modal-head">
              <h3 id="modalTitle">${Kost.esc(title)}</h3>
              <button type="button" class="modal-close" aria-label="Tutup modal" id="modalCloseBtn">&times;</button>
            </div>
            <div class="modal-body">
              <p id="modalDesc">${message}</p>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn pri" id="modalConfirmBtn">${Kost.esc(confirmText)}</button>
            </div>
          </div>
        `;
        overlay.setAttribute('aria-labelledby', 'modalTitle');
        overlay.setAttribute('aria-describedby', 'modalDesc');

        const confirmBtn = overlay.querySelector('#modalConfirmBtn');
        const closeBtn = overlay.querySelector('#modalCloseBtn');

        confirmBtn.onclick = () => closeModal(true);
        closeBtn.onclick = () => closeModal(true);
        overlay.onclick = e => {
          if (e.target === overlay) closeModal(true);
        };

        requestAnimationFrame(() => {
          overlay.classList.add('show');
          confirmBtn.focus();
        });
      });
    },
  };
})(window.Kost = window.Kost || {});
