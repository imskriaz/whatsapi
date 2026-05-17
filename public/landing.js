(function () {
  const header = document.querySelector('.site-header');
  const menuToggle = document.querySelector('[data-menu-toggle]');
  const planCards = Array.from(document.querySelectorAll('[data-plan]'));
  const planSelect = document.querySelector('[data-plan-select]');
  const planCtas = Array.from(document.querySelectorAll('[data-plan-cta]'));
  const form = document.querySelector('[data-contact-form]');
  const note = document.querySelector('[data-form-note]');
  const output = document.querySelector('[data-request-output]');
  const briefField = document.querySelector('[data-request-brief]');
  const copyButton = document.querySelector('[data-copy-request]');

  function selectPlan(plan) {
    planCards.forEach((card) => card.classList.toggle('active', card.dataset.plan === plan));
    if (planSelect) planSelect.value = plan;
    if (note) note.textContent = `${plan} selected. Add your email and use case to prepare the request.`;
  }

  if (menuToggle && header) {
    menuToggle.addEventListener('click', () => {
      const isOpen = header.classList.toggle('menu-open');
      menuToggle.setAttribute('aria-expanded', String(isOpen));
    });
  }

  document.querySelectorAll('.nav-links a, .header-actions a').forEach((link) => {
    link.addEventListener('click', () => {
      if (!header || !menuToggle) return;
      header.classList.remove('menu-open');
      menuToggle.setAttribute('aria-expanded', 'false');
    });
  });

  planCards.forEach((card) => {
    card.addEventListener('click', (event) => {
      if (event.target.closest('a')) return;
      selectPlan(card.dataset.plan);
    });
  });

  planCtas.forEach((cta) => {
    cta.addEventListener('click', () => selectPlan(cta.dataset.planCta));
  });

  if (planSelect) {
    planSelect.addEventListener('change', () => selectPlan(planSelect.value));
  }

  if (form) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const plan = data.get('plan') || 'WhatsApi package';
      const email = data.get('email') || 'your email';
      const message = String(data.get('message') || '').trim() || 'No launch notes provided yet.';
      const brief = [
        `WhatsApi purchase request`,
        `Package: ${plan}`,
        `Buyer email: ${email}`,
        `Launch notes: ${message}`,
        '',
        'Requested inclusions:',
        '- Self-hosted WhatsApp API package',
        '- Multi-session dashboard',
        '- Automation builder and webhook flows',
        '- API documentation and WordPress integration'
      ].join('\n');
      if (briefField) briefField.value = brief;
      if (output) output.hidden = false;
      if (note) {
        note.textContent = `Purchase request prepared for ${plan}. Copy the brief and send it to the seller.`;
      }
    });
  }

  if (copyButton && briefField) {
    copyButton.addEventListener('click', async () => {
      const text = briefField.value;
      briefField.focus();
      briefField.select();
      try {
        await navigator.clipboard.writeText(text);
        if (note) note.textContent = 'Purchase brief copied.';
      } catch (error) {
        const copied = document.execCommand && document.execCommand('copy');
        if (note) {
          note.textContent = copied
            ? 'Purchase brief copied.'
            : 'Copy is blocked by the browser. The brief is selected for manual copy.';
        }
      }
    });
  }
})();
