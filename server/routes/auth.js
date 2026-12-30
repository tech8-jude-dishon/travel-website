const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

  try {
    // Find user
    const [users] = await db.query('SELECT * FROM users WHERE email = ?', [email.trim()]);
    if (users.length === 0) return res.status(401).json({ error: 'Invalid email or password.' });

    const user = users[0];

    // Check password
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid email or password.' });

    // Check if admin
    const [admins] = await db.query('SELECT * FROM admins WHERE id = ?', [user.id]);
    if (admins.length === 0) return res.status(403).json({ error: 'Access Denied: You are not registered as an Admin Manager.' });

    const admin = admins[0];
    if (admin.status !== 'active') return res.status(403).json({ error: 'This account is inactive. Please contact your supervisor.' });

    // Generate JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role: admin.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: { id: user.id, email: user.email, full_name: user.full_name },
      profile: { id: admin.id, email: admin.email, full_name: admin.full_name, role: admin.role, status: admin.status }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// POST /api/auth/register  (active admins only) - create another admin account
router.post('/register', verifyToken, async (req, res) => {
  const { email, password, full_name } = req.body;
  if (!email || !password || !full_name) return res.status(400).json({ error: 'Email, password and full name are required.' });

  try {
    const [callers] = await db.query('SELECT status FROM admins WHERE id = ?', [req.user.id]);
    if (callers.length === 0 || callers[0].status !== 'active') {
      return res.status(403).json({ error: 'Only an active admin can create accounts.' });
    }

    const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email.trim()]);
    if (existing.length > 0) return res.status(409).json({ error: 'An account with this email already exists.' });

    const id = uuidv4();
    const password_hash = await bcrypt.hash(password, 10);
    await db.query(
      'INSERT INTO users (id, email, full_name, password_hash) VALUES (?, ?, ?, ?)',
      [id, email.trim(), full_name.trim(), password_hash]
    );
    await db.query(
      'INSERT INTO admins (id, email, full_name, role, status) VALUES (?, ?, ?, ?, ?)',
      [id, email.trim(), full_name.trim(), 'admin', 'active']
    );

    // No token here: the new admin signs in with their own password.
    res.status(201).json({ message: 'Admin account created.' });
  } catch (err) {
    console.error('Register error:', err);
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'An account with this email already exists.' });
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// GET /api/auth/me  (verify token and return profile)
router.get('/me', verifyToken, async (req, res) => {
  try {
    const [users] = await db.query('SELECT id, email, full_name FROM users WHERE id = ?', [req.user.id]);
    const [admins] = await db.query('SELECT * FROM admins WHERE id = ?', [req.user.id]);

    if (users.length === 0) return res.status(404).json({ error: 'User not found.' });
    if (admins.length === 0) return res.status(403).json({ error: 'Not an admin.' });
    if (admins[0].status !== 'active') return res.status(403).json({ error: 'Account inactive.' });

    res.json({ user: users[0], profile: admins[0] });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error.' });
  }
});

module.exports = router;
