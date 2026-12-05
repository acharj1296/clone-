const jwt = require('jsonwebtoken');

function sign(user) {
  return jwt.sign(
    { sub: String(user.id), email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '12h' }
  );
}

function readCookie(req, name) {
  const cookies = (req.headers.cookie || '').split(';');
  for (const item of cookies) {
    const index = item.indexOf('=');
    if (index < 0) continue;

    const key = item.slice(0, index).trim();
    if (key === name) {
      try {
        return decodeURIComponent(item.slice(index + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const browserId = req.params?.id;

  const token =
    header.startsWith('Bearer ')
      ? header.slice(7)
      : (req.query?.token ||
         (browserId ? readCookie(req, `gb_browser_${browserId}`) : ''));

  try {
    if (!token) throw new Error('Missing token');

    req.user = jwt.verify(token, process.env.JWT_SECRET);
    req.authToken = token;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication required' });
  }
}

module.exports = { sign, requireAuth, readCookie };
