const fs = require('fs');
const path = require('path');

const API_CATEGORIES = [
  { id: 'start', label: 'Start & Auth', description: 'Health, login, API keys, and WhatsApp sessions', icon: 'bi-key', groups: ['System', 'Auth', 'Sessions'] },
  { id: 'conversations', label: 'Chats & Messages', description: 'Read chats, send messages, contacts, and scheduling', icon: 'bi-chat-dots', groups: ['Chat History', 'Messaging', 'Contacts', 'Scheduling'] },
  { id: 'spaces', label: 'Groups & Channels', description: 'Groups, communities, newsletters, invites, and calls', icon: 'bi-people', groups: ['Groups', 'Communities', 'Newsletters', 'Invites & Calls'] },
  { id: 'profile_business', label: 'Profile & Business', description: 'Profile, privacy, catalog, labels, and quick replies', icon: 'bi-person-vcard', groups: ['Profile & Privacy', 'Business'] },
  { id: 'automation', label: 'Automation', description: 'Flows, moderation, and autoresponders', icon: 'bi-diagram-3', groups: ['Automation'] },
  { id: 'admin', label: 'Admin & Logs', description: 'Links, users, permissions, logs, and debug tools', icon: 'bi-shield-lock', groups: ['Links', 'Admin', 'Logs', 'Admin Debug'] },
];

const GROUP_ORDER = [
  'System', 'Auth', 'Sessions', 'Chat History', 'Messaging', 'Contacts', 'Scheduling',
  'Groups', 'Communities', 'Newsletters', 'Invites & Calls', 'Profile & Privacy',
  'Business', 'Automation', 'Links', 'Admin', 'Logs', 'Admin Debug',
];

const AUTH_SECURITY = [
  { ApiKeyAuth: [] },
];

const PUBLIC_OPERATIONS = new Set([
  'GET /api-docs.json',
  'GET /api/health',
  'POST /api/login',
  'POST /api/logout',
  'POST /api/register',
  'GET /api/magic-link-info',
  'POST /api/sessions/link',
  'POST /api/auth/link',
]);

const ROUTE_SOURCES = [
  '../auth/account.js',
  '../auth/links.js',
  '../auth/security.js',
  '../auth/users.js',
  '../ui/control.js',
  '../ui/logs.js',
  '../ui/observability.js',
  '../ui/search.js',
  '../whatsapp/admin.js',
  '../whatsapp/business.js',
  '../whatsapp/call.js',
  '../whatsapp/chat.js',
  '../whatsapp/community.js',
  '../whatsapp/contact.js',
  '../whatsapp/group.js',
  '../whatsapp/invite.js',
  '../whatsapp/message.js',
  '../whatsapp/newsletter.js',
  '../whatsapp/profile.js',
  '../whatsapp/session.js',
  '../whatsapp/tools.js',
  '../../automation/routes.js',
];

function expressPathToOpenApi(routePath) {
  return String(routePath || '').replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function fullApiPath(routePath) {
  const raw = String(routePath || '');
  if (raw.startsWith('/api/')) return expressPathToOpenApi(raw);
  return expressPathToOpenApi('/api' + raw);
}

function inferGroup(apiPath, method) {
  const p = String(apiPath || '');
  if (p === '/api/health' || p.startsWith('/api-docs')) return 'System';
  if (p.startsWith('/api/admin/recovery') || p.startsWith('/api/admin/debug')) return 'Admin Debug';
  if (/^\/api\/(login|logout|me|login\/|profile$|profile\/|avatar|api-key|prefs|system-settings|2fa|push|register)/.test(p)) return 'Auth';
  if (/^\/api\/(session-link|app-login-qr|magic-link-info|magic-links|my-links|user-magic-links|sessions\/link|auth\/link)/.test(p)) return 'Links';
  if (/^\/api\/(users|role-permissions|session-permissions|session-resource-access|admin\/sessions|queues|qr)/.test(p)) return 'Admin';
  if (p.startsWith('/api/logs')) return 'Logs';
  if (/^\/api\/(automation|groups\/gatekeeper|autorespond|group-moderation)/.test(p)) return 'Automation';
  if (p.startsWith('/api/sessions')) return 'Sessions';
  if (p.startsWith('/api/messages/schedule') || p.startsWith('/api/messages/scheduled')) return 'Scheduling';
  if (/^\/api\/(send|status\/send|bulk\/send|chats\/bulk-|messages\/action|messages\/edit|chats\/action|chats\/mark-|chats\/delete|chats\/archive|chats\/pin|chats\/mute|chats\/block|chats\/disappearing|chats\/presence|chats\/react|chats\/star|chats\/delete-message|chats\/messages\/delete|chats\/forward|chats\/send-poll-vote|chats\/poll-results|chats\/event-responses)/.test(p)) return 'Messaging';
  if (/^\/api\/(chats|search-messages)/.test(p)) return 'Chat History';
  if (p.startsWith('/api/contacts')) return 'Contacts';
  if (p.startsWith('/api/groups') || p.startsWith('/api/sync/participating')) return 'Groups';
  if (p.startsWith('/api/communities')) return 'Communities';
  if (p.startsWith('/api/newsletters')) return 'Newsletters';
  if (p.startsWith('/api/invites') || p.startsWith('/api/calls')) return 'Invites & Calls';
  if (/^\/api\/(bots|profile\/|privacy-settings|blocklist)/.test(p)) return 'Profile & Privacy';
  if (p.startsWith('/api/business')) return 'Business';
  return method === 'GET' ? 'System' : 'Admin';
}

function categoryForGroup(group) {
  return API_CATEGORIES.find((cat) => cat.groups.includes(group)) || {
    id: 'other',
    label: 'Other',
    description: 'Other supported API routes',
    icon: 'bi-box',
    groups: ['Other'],
  };
}

function labelFor(method, apiPath) {
  const shortPath = apiPath.replace(/^\/api/, '') || '/';
  return `${method.toUpperCase()} ${shortPath}`;
}

function summaryFor(method, apiPath) {
  const clean = apiPath
    .replace(/^\/api\//, '')
    .replace(/[{}]/g, '')
    .replace(/[/-]+/g, ' ')
    .trim();
  const action = method === 'GET' ? 'Get' : method === 'POST' ? 'Create or run' : method === 'PUT' || method === 'PATCH' ? 'Update' : method === 'DELETE' ? 'Delete' : method;
  return `${action} ${clean || 'API status'}`;
}

function exampleValueForParam(name) {
  if (name === 'sessionId') return 'session_xxx';
  if (name === 'id' || name === 'userId' || name === 'logId') return 1;
  if (name === 'token') return 'TOKEN_HERE';
  if (name === 'jid' || name === 'groupJid' || name === 'communityJid') return '120363...@g.us';
  if (name === 'newsletterJid') return '120363...@newsletter';
  if (name === 'resourceType') return 'group';
  if (name === 'resourceId') return '120363...@g.us';
  return name;
}

function bodyExampleFor(method, apiPath) {
  if (method === 'GET' || method === 'DELETE') return null;
  const body = {};
  if (!apiPath.includes('{sessionId}') && !/^\/api\/(login|register|auth\/link|sessions\/link|magic-link-info)/.test(apiPath)) body.sessionId = '';
  if (apiPath.includes('/login')) Object.assign(body, { username: 'user@example.com', password: 'secret-123' });
  if (apiPath.includes('/register')) Object.assign(body, { name: 'New User', email: 'user@example.com', phone: '8801...', password: 'secret-123', role: 'user' });
  if (apiPath.includes('/send')) Object.assign(body, { chatId: '+8801628301525', type: 'text', text: 'Hello!' });
  if (apiPath.includes('/chats/messages')) Object.assign(body, { chatId: '8801...@s.whatsapp.net', limit: 50 });
  if (apiPath.includes('/chats/') || apiPath.endsWith('/chats')) body.chatId = body.chatId || '8801...@s.whatsapp.net';
  if (apiPath.includes('/groups')) body.groupId = body.groupId || '120363...@g.us';
  if (apiPath.includes('/communities')) body.communityId = body.communityId || '120363...@g.us';
  if (apiPath.includes('/newsletters')) body.jid = body.jid || '120363...@newsletter';
  if (apiPath.includes('/contacts')) body.jid = body.jid || '8801...@s.whatsapp.net';
  if (apiPath.includes('/messages/schedule')) Object.assign(body, { chatId: '8801...@s.whatsapp.net', message: 'Hello later', sendAt: 1776000000000 });
  if (apiPath.includes('/automation/flows')) Object.assign(body, { name: 'Welcome flow', enabled: true, definition: { nodes: [], edges: [] } });
  if (apiPath.includes('/user-magic-links')) Object.assign(body, { label: 'Customer Portal', expiresInMinutes: 1440, oneTime: true });
  if (apiPath.includes('/magic-links')) Object.assign(body, { label: 'Group Share', resourceType: 'group', resourceId: '120363...@g.us', oneTime: true });
  return body;
}

function pathParameters(apiPath) {
  return [...String(apiPath || '').matchAll(/\{([^}]+)\}/g)].map((match) => ({
    in: 'path',
    name: match[1],
    required: true,
    schema: { type: typeof exampleValueForParam(match[1]) === 'number' ? 'integer' : 'string' },
    example: exampleValueForParam(match[1]),
  }));
}

function queryParameters(apiPath) {
  const queryHints = [];
  if (/\/(chats|contacts|groups|communities|calls|messages\/scheduled)/.test(apiPath) && !apiPath.includes('{sessionId}')) {
    queryHints.push({ in: 'query', name: 'sessionId', required: false, schema: { type: 'string' }, example: 'session_xxx' });
  }
  if (apiPath.includes('/logs') || apiPath.includes('/automation/flows/{id}/logs') || apiPath.includes('/automation/flows/{id}/contexts')) {
    queryHints.push({ in: 'query', name: 'limit', required: false, schema: { type: 'integer' }, example: 50 });
  }
  return queryHints;
}

function isPublicOperation(method, apiPath) {
  return PUBLIC_OPERATIONS.has(`${String(method || '').toUpperCase()} ${apiPath}`);
}

function operationFor(method, apiPath) {
  const group = inferGroup(apiPath, method);
  const category = categoryForGroup(group);
  const example = bodyExampleFor(method, apiPath);
  const op = {
    tags: [group],
    summary: summaryFor(method, apiPath),
    operationId: `${method.toLowerCase()}_${apiPath.replace(/^\/api\/?/, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'root'}`,
    parameters: [...pathParameters(apiPath), ...queryParameters(apiPath)],
    responses: {
      200: { description: 'Successful response' },
      400: { description: 'Invalid request' },
      401: { description: 'Authentication required' },
    },
    'x-category': category.id,
    'x-category-label': category.label,
    'x-category-description': category.description,
    'x-category-icon': category.icon,
    'x-group': group,
    'x-endpoint-label': labelFor(method, apiPath),
  };
  op.security = isPublicOperation(method, apiPath) ? [] : AUTH_SECURITY;
  if (example) {
    op.requestBody = {
      required: false,
      content: {
        'application/json': {
          schema: { type: 'object', additionalProperties: true },
          example,
        },
      },
    };
  }
  return op;
}

function scanRouteFile(relativePath) {
  const filePath = path.resolve(__dirname, relativePath);
  if (!fs.existsSync(filePath)) return [];
  const source = fs.readFileSync(filePath, 'utf8');
  const routes = [];
  const pattern = /(?:router|\w+Router|app)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = pattern.exec(source))) {
    const routePath = match[2];
    if (routePath === '/' || routePath === '/app' || routePath === '/dashboard' || routePath === '/automation' || routePath === '/sw.js' || routePath === '/api-docs' || routePath === '/app/instance' || routePath === '/app/instance/' || routePath === '/app/instance/:id' || routePath === '/app/classic' || routePath === '/app/classic/' || routePath === '/app/classic/:id' || routePath === '/device' || routePath === '/device/' || routePath === '/device/:id') continue;
    routes.push({ method: match[1].toUpperCase(), path: fullApiPath(routePath) });
  }
  return routes;
}

function buildPaths() {
  const routes = [
    { method: 'GET', path: '/api-docs.json' },
    ...ROUTE_SOURCES.flatMap(scanRouteFile),
  ];
  const unique = new Map();
  for (const route of routes) unique.set(`${route.method} ${route.path}`, route);
  const rank = new Map(GROUP_ORDER.map((group, index) => [group, index]));
  const sorted = [...unique.values()].sort((a, b) => {
    const groupA = inferGroup(a.path, a.method);
    const groupB = inferGroup(b.path, b.method);
    const rankA = rank.has(groupA) ? rank.get(groupA) : Number.MAX_SAFE_INTEGER;
    const rankB = rank.has(groupB) ? rank.get(groupB) : Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (a.path !== b.path) return a.path.localeCompare(b.path);
    return a.method.localeCompare(b.method);
  });
  const paths = {};
  for (const route of sorted) {
    if (!paths[route.path]) paths[route.path] = {};
    paths[route.path][route.method.toLowerCase()] = operationFor(route.method, route.path);
  }
  return paths;
}

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'WhatsApi',
    version: '2.0.0-alpha',
    description: 'Clean API foundation for session-first WhatsApp management.',
  },
  servers: [{ url: '/' }],
  tags: GROUP_ORDER.map((name) => ({ name })),
  'x-api-categories': API_CATEGORIES,
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: 'User API key or configured master API key.',
      },
    },
  },
  paths: buildPaths(),
};
