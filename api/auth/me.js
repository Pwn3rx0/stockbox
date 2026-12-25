const { getSession } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const session = getSession(req);
  if (!session) return res.status(200).json({ user: null });
  return res.status(200).json({ user: { username: session.username, role: session.role } });
};
