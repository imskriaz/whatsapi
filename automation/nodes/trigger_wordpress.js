// Automation node definition: trigger_wordpress
(function registertrigger_wordpressNode() {
  window.registerAutomationNode('trigger_wordpress', {
    label: 'WordPress',
    color: '#21759b',
    category: 'trigger',
    description: 'Fires when the WordPress plugin pushes a WordPress event',
    outputs: ['payload','event','eventName','source','site','summary','text','entityId','userId','postId','commentId','email','phone','timestamp','rawWordPress'],
    inputs: [],
  });
})();
