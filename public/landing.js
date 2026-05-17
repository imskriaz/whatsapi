(function () {
  const header = document.querySelector('.site-header');
  const menuToggle = document.querySelector('[data-menu-toggle]');
  const planCards = Array.from(document.querySelectorAll('[data-plan]'));
  const planSelect = document.querySelector('[data-plan-select]');
  const planCtas = Array.from(document.querySelectorAll('[data-plan-cta]'));
  const form = document.querySelector('[data-contact-form]');
  const note = document.querySelector('[data-form-note]');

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
      if (note) {
        note.textContent = `Purchase request prepared for ${plan}. Contact the seller with ${email} and your launch notes.`;
      }
    });
  }
})();
