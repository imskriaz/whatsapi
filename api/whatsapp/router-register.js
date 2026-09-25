const registerCommunityRoutes = require('./community');
const registerNewsletterRoutes = require('./newsletter');
const registerProfileRoutes = require('./profile');
const registerBusinessRoutes = require('./business');
const registerContactRoutes = require('./contact');
const registerGroupRoutes = require('./group');
const registerAdminRoutes = require('./admin');
const registerChatRoutes = require('./chat');
const registerMessageRoutes = require('./message');
const registerSessionRoutes = require('./session');
const registerCallRoutes = require('./call');
const registerInviteRoutes = require('./invite');

module.exports = function registerWhatsappRoutes(router, routeDeps) {
  registerSessionRoutes(router, routeDeps.session);
  registerAdminRoutes(router, routeDeps.admin);
  registerChatRoutes(router, routeDeps.chat);
  registerMessageRoutes(router, routeDeps.message);
  registerProfileRoutes(router, routeDeps.profile);
  registerCallRoutes(router, routeDeps.call);
  registerBusinessRoutes(router, routeDeps.business);
  registerInviteRoutes(router, routeDeps.invite);
  registerGroupRoutes(router, routeDeps.group);
  registerCommunityRoutes(router, routeDeps.community);
  registerNewsletterRoutes(router, routeDeps.newsletter);
  registerContactRoutes(router, routeDeps.contact);
};
