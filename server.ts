/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { db } from './src/server/db.ts';

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Midldewares
  app.use(express.json({ limit: '10mb' })); // support base64 screenshot uploads

  // --- API Endpoints ---

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Auth: Register
  app.post('/api/auth/register', (req, res) => {
    try {
      const { name, email, phone, password, referredBy } = req.body;
      
      if (!name || !email || !phone || !password) {
        return res.status(400).json({ error: 'All fields are required.' });
      }

      const existing = db.findUserByEmail(email);
      if (existing) {
        return res.status(400).json({ error: 'Email already registered.' });
      }

      // Check referral code
      let validatedReferralCode: string | undefined = undefined;
      if (referredBy) {
        const referrer = db.findUserByReferralCode(referredBy.trim());
        if (referrer) {
          validatedReferralCode = referrer.referralCode;
        } else {
          return res.status(400).json({ error: 'Invalid referral code provided.' });
        }
      }

      const userId = 'usr-' + Math.random().toString(36).substr(2, 9);
      const referralCode = 'GN' + name.replace(/[^a-zA-Z]/g, '').slice(0, 5).toUpperCase() + Math.floor(100 + Math.random() * 900);

      const newUser = db.createUser({
        id: userId,
        name,
        email,
        phone,
        password,
        role: 'user',
        referralCode,
        referredBy: validatedReferralCode,
        membershipStatus: 'inactive',
        registeredAt: new Date().toISOString()
      });

      res.status(201).json({ user: newUser });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Auth: Login
  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const user = db.findUserByEmail(email);
      if (!user || user.password !== password) {
        return res.status(400).json({ error: 'Invalid email or password.' });
      }

      const { password: _, ...cleanedUser } = user;
      res.json({ user: cleanedUser });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Auth: Me / Get profile
  app.get('/api/auth/me', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized. X-User-Id header missing.' });
      }

      const user = db.findUserById(userId);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      const { password, ...cleanedUser } = user;
      res.json({ user: cleanedUser });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Auth: Update Profile
  app.put('/api/auth/profile', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }

      const { name, phone } = req.body;
      const updatedUser = db.updateUser(userId, { name, phone });
      res.json({ user: updatedUser });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Plans Management
  app.get('/api/plans', (req, res) => {
    try {
      res.json({ plans: db.getPlans() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/plans/:id', (req, res) => {
    try {
      const { id } = req.params;
      const { price, benefits } = req.body;
      const updatedPlan = db.updatePlan(id, { price, benefits });
      res.json({ plan: updatedPlan });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Payments / Submissions
  app.get('/api/payments', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }

      const user = db.findUserById(userId);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      if (user.role === 'admin') {
        res.json({ payments: db.getPayments() });
      } else {
        res.json({ payments: db.getUserPayments(userId) });
      }
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/payments/submit', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }

      const { userName, userPhone, planId, transactionId, screenshotUrl } = req.body;
      if (!userName || !userPhone || !planId || !transactionId) {
        return res.status(400).json({ error: 'Required fields missing: userName, userPhone, planId, transactionId.' });
      }

      const plan = db.getPlans().find(p => p.id === planId);
      if (!plan) {
         return res.status(404).json({ error: 'Selected plan not found.' });
      }

      // Create payment submission
      const submissionId = 'sub-' + Math.random().toString(36).substr(2, 9);
      const newSubmission = db.createPayment({
        id: submissionId,
        userId,
        userName,
        userPhone,
        planId: plan.id,
        planName: plan.name,
        price: plan.price,
        transactionId,
        screenshotUrl: screenshotUrl || '',
        status: 'pending',
        submittedAt: new Date().toISOString()
      });

      // Update user current status to pending
      db.updateUser(userId, { membershipStatus: 'pending' });

      res.status(201).json({ submission: newSubmission });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/payments/:id/approve', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const approvedPayment = db.approvePayment(req.params.id);
      res.json({ payment: approvedPayment });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/payments/:id/reject', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const { reason } = req.body;
      if (!reason) {
        return res.status(400).json({ error: 'Reason is required for rejection.' });
      }

      const rejectedPayment = db.rejectPayment(req.params.id, reason);
      res.json({ payment: rejectedPayment });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Admin: View all users list
  app.get('/api/admin/users', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      res.json({ users: db.getUsers() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Admin: Update user details or role
  app.put('/api/admin/users/:userId', (req, res) => {
    try {
      const adminId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(adminId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const { userId } = req.params;
      const { name, email, phone, role, membershipStatus, password } = req.body;

      const updatedUser = db.updateUser(userId, {
        name,
        email,
        phone,
        role,
        membershipStatus,
        ...(password ? { password } : {})
      });

      res.json({ user: updatedUser });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Admin: Delete user registration
  app.delete('/api/admin/users/:userId', (req, res) => {
    try {
      const adminId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(adminId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const { userId } = req.params;
      if (userId === adminId) {
        return res.status(400).json({ error: 'You are forbidden from self-deletion.' });
      }

      db.deleteUser(userId);
      res.json({ success: true, message: 'User database record purged successfully.' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Referral System API
  app.get('/api/referrals/stats', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }

      const stats = db.getReferralStats(userId);
      res.json({ stats });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/referrals/config', (req, res) => {
    try {
      res.json({ config: db.getReferralConfig() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/referrals/config', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const { rewardPercentage, minPayoutPkr } = req.body;
      const updatedConfig = db.updateReferralConfig({ 
        rewardPercentage: Number(rewardPercentage), 
        minPayoutPkr: Number(minPayoutPkr) 
      });

      res.json({ config: updatedConfig });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Announcements
  app.get('/api/announcements', (req, res) => {
    try {
      res.json({ announcements: db.getAnnouncements() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/announcements', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
         return res.status(403).json({ error: 'Access forbidden.' });
      }

      const { title, content, type } = req.body;
      if (!title || !content) {
         return res.status(400).json({ error: 'Title and Content are required.' });
      }

      const newAnn = db.createAnnouncement({ title, content, type: type || 'info' });
      res.status(201).json({ announcement: newAnn });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/announcements/:id', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
         return res.status(403).json({ error: 'Access forbidden.' });
      }

      db.deleteAnnouncement(req.params.id);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Support Request Tickets
  app.get('/api/support/tickets', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      res.json({ tickets: db.getTickets() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/support/ticket', (req, res) => {
    try {
      const { name, email, message } = req.body;
      if (!name || !email || !message) {
         return res.status(400).json({ error: 'Columns name, email and message are mandatory.' });
      }

      const newTkt = db.createTicket({ name, email, message });
      res.status(201).json({ ticket: newTkt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/support/tickets/:id/reply', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      const admin = db.findUserById(userId || '');
      if (!admin || admin.role !== 'admin') {
        return res.status(403).json({ error: 'Access forbidden.' });
      }

      const ticket = db.replyTicket(req.params.id);
      res.json({ ticket });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Notifications
  app.get('/api/notifications', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }
      res.json({ notifications: db.getNotificationsByUser(userId) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/notifications/read-all', (req, res) => {
    try {
      const userId = req.headers['x-user-id'] as string;
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }
      db.markAllNotificationsRead(userId);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    try {
      db.markNotificationAsRead(req.params.id);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });


  // --- Vite Dev Server & SPA Route Fallback Setup ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[GrowthNest] Server running on http://localhost:${PORT}`);
  });
}

startServer();
