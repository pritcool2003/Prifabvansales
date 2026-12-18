const express = require('express');
const router = express.Router();
const db = require('../database');
const requireRole = require('../middleware/requireRole');

const redactAISettings = (settings) => ({
    id: settings?.id,
    provider: settings?.provider || 'MOCK',
    modelUrl: settings?.modelUrl || null,
    updatedAt: settings?.updatedAt,
    hasApiKey: Boolean(settings?.apiKey)
});

// Get AI Settings
router.get('/', requireRole(['ADMIN']), async (req, res) => {
    try {
        let settings = await db.prisma.aISettings.findFirst();

        // Create default if not exists
        if (!settings) {
            settings = await db.prisma.aISettings.create({
                data: {
                    provider: 'MOCK'
                }
            });
        }

        res.json(redactAISettings(settings));
    } catch (error) {
        console.error('Get AI settings error:', error);
        res.status(500).json({ error: 'Failed to fetch AI settings' });
    }
});

// Update AI Settings
router.put('/', requireRole(['ADMIN']), async (req, res) => {
    try {
        const { provider, apiKey, modelUrl } = req.body;

        let settings = await db.prisma.aISettings.findFirst();

        if (settings) {
            settings = await db.prisma.aISettings.update({
                where: { id: settings.id },
                data: {
                    provider,
                    apiKey,
                    modelUrl
                }
            });
        } else {
            settings = await db.prisma.aISettings.create({
                data: {
                    provider,
                    apiKey,
                    modelUrl
                }
            });
        }

        res.json(redactAISettings(settings));
    } catch (error) {
        console.error('Update AI settings error:', error);
        res.status(500).json({ error: 'Failed to update AI settings' });
    }
});

module.exports = router;
