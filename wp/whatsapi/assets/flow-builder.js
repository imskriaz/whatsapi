(function () {
  const root = document.getElementById('whatsapiFlowBuilder');
  if (!root || !window.WhatsApiFlowBuilder) return;

  const statusEl = root.querySelector('[data-role="status"]');
  const listEl = root.querySelector('[data-role="flow-list"]');
  const form = root.querySelector('[data-role="flow-form"]');
  const triggerPreview = root.querySelector('[data-role="trigger-node"]');
  const deleteBtn = root.querySelector('[data-action="delete-flow"]');
  const state = { flows: [] };

  function setStatus(message, isError) {
    statusEl.textContent = message || '';
    statusEl.style.color = isError ? '#b32d2e' : '#1d2327';
  }

  function post(action, data) {
    const body = new URLSearchParams();
    body.set('action', action);
    body.set('nonce', WhatsApiFlowBuilder.nonce);
    Object.entries(data || {}).forEach(([key, value]) => {
      body.set(key, value == null ? '' : String(value));
    });
    return fetch(WhatsApiFlowBuilder.ajaxUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body,
    }).then((response) => response.json());
  }

  function appData(response) {
    return response && response.data && response.data.data !== undefined ? response.data.data : response.data;
  }

  function flowTriggerType(flow) {
    const nodes = flow && flow.definition && Array.isArray(flow.definition.nodes) ? flow.definition.nodes : [];
    const node = nodes.find((item) => item.type === 'trigger_wordpress' || item.type === 'trigger_buddypress' || item.type === 'trigger_woocommerce');
    return node ? node.type : 'trigger_wordpress';
  }

  function flowActionData(flow) {
    const nodes = flow && flow.definition && Array.isArray(flow.definition.nodes) ? flow.definition.nodes : [];
    const node = nodes.find((item) => item.type === 'action_send');
    return node && node.data ? node.data : {};
  }

  function renderList() {
    listEl.innerHTML = '';
    const flows = state.flows.filter((flow) => ['trigger_wordpress', 'trigger_buddypress', 'trigger_woocommerce'].includes(flowTriggerType(flow)));
    if (!flows.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No WordPress plugin flows found in the app yet.';
      listEl.appendChild(empty);
      return;
    }
    flows.forEach((flow) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button';
      btn.textContent = `${flow.name || 'Untitled'} (${flowTriggerType(flow).replace('trigger_', '')})`;
      btn.addEventListener('click', () => loadFlow(flow));
      listEl.appendChild(btn);
    });
  }

  function updateTriggerPreview() {
    const selected = form.elements.triggerType.value.replace('trigger_', '');
    triggerPreview.textContent = selected.charAt(0).toUpperCase() + selected.slice(1);
  }

  function resetForm() {
    form.reset();
    form.elements.id.value = '';
    form.elements.revision.value = '';
    form.elements.name.value = '';
    form.elements.triggerType.value = 'trigger_wordpress';
    form.elements.chatId.value = '';
    form.elements.message.value = 'New {{source}} event: {{summary}}';
    form.elements.enabled.checked = true;
    deleteBtn.style.display = 'none';
    updateTriggerPreview();
  }

  function loadFlow(flow) {
    const actionData = flowActionData(flow);
    form.elements.id.value = flow.id || '';
    form.elements.revision.value = flow.revision || '';
    form.elements.name.value = flow.name || '';
    form.elements.triggerType.value = flowTriggerType(flow);
    form.elements.chatId.value = actionData.chatId || '';
    form.elements.message.value = actionData.message || 'New {{source}} event: {{summary}}';
    form.elements.enabled.checked = !!flow.enabled;
    deleteBtn.style.display = '';
    updateTriggerPreview();
  }

  function loadFlows() {
    setStatus('Loading flows from app...');
    post('whatsapi_flow_list').then((response) => {
      if (!response || !response.success) throw new Error(response && response.error && response.error.message ? response.error.message : 'Could not load flows.');
      const data = appData(response);
      state.flows = Array.isArray(data) ? data : [];
      renderList();
      setStatus('Loaded flows from app.');
    }).catch((error) => setStatus(error.message, true));
  }

  root.querySelector('[data-action="new-flow"]').addEventListener('click', resetForm);
  root.querySelector('[data-action="refresh"]').addEventListener('click', loadFlows);
  form.elements.triggerType.addEventListener('change', updateTriggerPreview);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = form.elements.id.value.trim();
    const action = id ? 'whatsapi_flow_update' : 'whatsapi_flow_create';
    setStatus('Saving flow in app...');
    post(action, {
      id,
      revision: form.elements.revision.value,
      name: form.elements.name.value,
      triggerType: form.elements.triggerType.value,
      chatId: form.elements.chatId.value,
      message: form.elements.message.value,
      enabled: form.elements.enabled.checked ? '1' : '',
    }).then((response) => {
      if (!response || !response.success) throw new Error(response && response.error && response.error.message ? response.error.message : 'Could not save flow.');
      setStatus('Flow saved in app.');
      loadFlows();
    }).catch((error) => setStatus(error.message, true));
  });

  deleteBtn.addEventListener('click', () => {
    const id = form.elements.id.value.trim();
    if (!id || !window.confirm('Delete this flow from the WhatsApi app?')) return;
    setStatus('Deleting flow from app...');
    post('whatsapi_flow_delete', { id }).then((response) => {
      if (!response || !response.success) throw new Error(response && response.error && response.error.message ? response.error.message : 'Could not delete flow.');
      resetForm();
      loadFlows();
      setStatus('Flow deleted from app.');
    }).catch((error) => setStatus(error.message, true));
  });

  resetForm();
  loadFlows();
})();
