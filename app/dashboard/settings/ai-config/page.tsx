'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { toast } from 'sonner';

export default function AIConfigPage() {
    const [loading, setLoading] = useState(false);
    const [config, setConfig] = useState({
        provider: 'MOCK',
        apiKey: '',
        modelUrl: ''
    });

    useEffect(() => {
        fetchConfig();
    }, []);

    const fetchConfig = async () => {
        try {
            const data = await api.getAISettings();
            if (data) setConfig(data);
        } catch (error) {
            console.error(error);
        }
    };

    const handleSave = async () => {
        setLoading(true);
        try {
            await api.updateAISettings(config);
            toast.success('AI Settings updated successfully');
        } catch (error) {
            toast.error('Failed to update settings');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <h1 className="text-3xl font-bold">AI Service Configuration</h1>

            <Card>
                <CardHeader>
                    <CardTitle>Image Recognition Provider</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="space-y-2">
                        <Label>Provider</Label>
                        <Select
                            value={config.provider}
                            onValueChange={(val) => setConfig({ ...config, provider: val })}
                        >
                            <SelectTrigger>
                                <SelectValue placeholder="Select Provider" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="MOCK">Mock Simulation (Demo)</SelectItem>
                                <SelectItem value="GOOGLE">Google Cloud Vision</SelectItem>
                                <SelectItem value="AWS">Amazon Rekognition</SelectItem>
                                <SelectItem value="CUSTOM">Custom Model (TensorFlow/YOLO)</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    {config.provider !== 'MOCK' && (
                        <div className="space-y-2">
                            <Label>API Key / Access Token</Label>
                            <Input
                                type="password"
                                value={config.apiKey || ''}
                                onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                                placeholder="Enter API Key"
                            />
                        </div>
                    )}

                    {config.provider === 'CUSTOM' && (
                        <div className="space-y-2">
                            <Label>Model Endpoint URL</Label>
                            <Input
                                value={config.modelUrl || ''}
                                onChange={(e) => setConfig({ ...config, modelUrl: e.target.value })}
                                placeholder="https://api.example.com/predict"
                            />
                        </div>
                    )}

                    <Button onClick={handleSave} disabled={loading}>
                        {loading ? 'Saving...' : 'Save Configuration'}
                    </Button>
                </CardContent>
            </Card>
        </div>
    );
}
