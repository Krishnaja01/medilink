const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

mongoose.connect(process.env.MONGO_URL || 'mongodb://localhost:27017/medchain_fr')
  .then(() => console.log('✅ Connected to MongoDB'))
  .catch((err) => console.error('❌ MongoDB connection error:', err));

const storage = multer.diskStorage({
  destination: function (req, file, cb) { cb(null, 'uploads/'); },
  filename: function (req, file, cb) { cb(null, Date.now() + '-' + file.originalname); }
});
const upload = multer({ storage });

const campaignSchema = new mongoose.Schema({
  title: String,
  description: String,
  goalAmount: Number,
  raisedAmount: { type: Number, default: 0 },
  endDate: Date,
  creatorId: String,
  withdrawn: { type: Boolean, default: false },
  medicalReport: String,
  verified: { type: Boolean, default: false }
});
const Campaign = mongoose.model('Campaign', campaignSchema);

const userSchema = new mongoose.Schema({
  fullName: String,
  email: { type: String, unique: true },
  password: String
});
const User = mongoose.model('User', userSchema);

// ─── AUTH ──────────────────────────────────────────────────
app.post('/api/register', async (req, res) => {
  const { fullName, email, password } = req.body;
  try {
    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ message: 'Email already registered' });
    const user = new User({ fullName, email, password });
    await user.save();
    res.json({ message: 'Registration successful', user });
  } catch (err) {
    res.status(500).json({ message: 'Error registering user' });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({ email, password });
    if (!user) return res.status(401).json({ message: 'Invalid email or password' });
    res.json({ message: 'Login successful', user });
  } catch (err) {
    res.status(500).json({ message: 'Error logging in' });
  }
});

// ─── ADMIN ─────────────────────────────────────────────────
const ADMIN_EMAIL = 'admin@medilink.com';
const ADMIN_PASSWORD = 'admin123';

app.post('/api/admin/login', (req, res) => {
  const { email, password } = req.body;
  if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    res.json({ message: 'Admin login successful' });
  } else {
    res.status(401).json({ message: 'Invalid admin credentials' });
  }
});

// Admin sees ALL campaigns including pending
app.get('/api/admin/campaigns', async (req, res) => {
  try {
    const campaigns = await Campaign.find();
    res.json(campaigns);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching campaigns' });
  }
});

// ─── CAMPAIGNS ─────────────────────────────────────────────

// Public - only verified campaigns
app.get('/api/campaigns', async (req, res) => {
  try {
    const campaigns = await Campaign.find({ verified: true });
    res.json(campaigns);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching campaigns' });
  }
});

app.get('/api/campaigns/:id', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching campaign' });
  }
});

app.post('/api/campaigns', upload.single('medicalReport'), async (req, res) => {
  try {
    const { patientName, medicalCondition, campaignDesc, fundingGoal, endDate, creatorId } = req.body;
    const newCampaign = new Campaign({
      title: patientName,
      description: `${medicalCondition} - ${campaignDesc}`,
      goalAmount: parseInt(fundingGoal),
      endDate,
      creatorId,
      medicalReport: req.file.filename
      // verified defaults to false — needs admin approval
    });
    await newCampaign.save();
    res.status(201).json({ message: 'Campaign created successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Error creating campaign' });
  }
});

// Specific routes BEFORE generic /:id
app.post('/api/campaigns/:id/withdraw', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    if (campaign.raisedAmount < campaign.goalAmount || campaign.withdrawn) {
      return res.json({ message: 'Cannot withdraw. Goal not reached or already withdrawn.' });
    }
    const platformFee = Math.round(campaign.raisedAmount * 0.05);
    const amountToWithdraw = campaign.raisedAmount - platformFee;
    campaign.withdrawn = true;
    await campaign.save();
    res.json({
      message: `₹${amountToWithdraw.toLocaleString()} withdrawn successfully after 5% platform fee of ₹${platformFee.toLocaleString()}.`
    });
  } catch (err) {
    res.status(500).json({ message: 'Error processing withdrawal' });
  }
});

app.patch('/api/campaigns/:id/verify', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    campaign.verified = !campaign.verified;
    await campaign.save();
    res.json({ message: `Campaign ${campaign.verified ? 'verified' : 'unverified'}`, campaign });
  } catch (err) {
    res.status(500).json({ message: 'Error verifying campaign' });
  }
});

app.patch('/api/campaigns/:id', async (req, res) => {
  try {
    const { raisedAmount } = req.body;
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    campaign.raisedAmount += raisedAmount;
    await campaign.save();
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ message: 'Error updating campaign' });
  }
});

app.delete('/api/campaigns/:id', async (req, res) => {
  try {
    await Campaign.findByIdAndDelete(req.params.id);
    res.json({ message: 'Campaign deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Error deleting campaign' });
  }
});

// ─── USERS ─────────────────────────────────────────────────
// Users see their own campaigns regardless of verified status
app.get('/api/users/:userId/campaigns', async (req, res) => {
  try {
    const campaigns = await Campaign.find({ creatorId: req.params.userId });
    res.json(campaigns);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching user campaigns' });
  }
});

app.listen(port, () => console.log(`🚀 Server running at http://localhost:${port}`));