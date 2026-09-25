// Automation node definition: trigger_woocommerce
(function registertrigger_woocommerceNode() {
  window.registerAutomationNode('trigger_woocommerce', {
    label: 'WooCommerce',
    color: '#96588a',
    category: 'trigger',
    description: 'Fires when the WordPress plugin pushes a WooCommerce event',
    outputs: ['payload','event','eventName','source','site','summary','text','entityId','orderId','customerId','email','phone','total','currency','status','oldStatus','newStatus','timestamp','rawWooCommerce'],
    inputs: [],
  });
})();
