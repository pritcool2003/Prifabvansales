'use client';

import { translate } from '@/lib/i18n/translate';
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    Legend,
    ResponsiveContainer,
    PieChart,
    Pie,
    Cell
} from 'recharts';

const COLORS = ['#0F8F84', '#D9921E', '#4F6D8F', '#C4553A'];

type ForecastResponse = {
    history?: Record<string, number>;
    forecast?: Array<{ month: string; predicted: number }>;
    trend?: string;
};

type ABCResponse = {
    summary?: {
        A?: number;
        B?: number;
        C?: number;
    };
};

type SalesmanScore = {
    id: string;
    name: string;
    score: number;
    metrics?: {
        visits?: number;
        orderCount?: number;
        totalSales?: number;
    };
};

export default function AnalyticsPage() {
    const [forecast, setForecast] = useState<ForecastResponse | null>(null);
    const [abc, setAbc] = useState<ABCResponse | null>(null);
    const [scores, setScores] = useState<SalesmanScore[]>([]);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            const [forecastData, abcData, scoresData] = await Promise.all([
                api.getSalesForecast(),
                api.getABCAnalysis(),
                api.getSalesmanScores()
            ]);

            setForecast(forecastData ?? null);
            setAbc(abcData ?? null);
            setScores(Array.isArray(scoresData) ? scoresData : []);
        } catch (error) {
            console.error(error);
        }
    };

    const forecastHistory = forecast?.history ?? {};
    const forecastItems = Array.isArray(forecast?.forecast) ? forecast.forecast : [];
    const forecastChartData = [
        ...Object.entries(forecastHistory).map(([month, sales]) => ({ name: month, sales, type: 'History' })),
        ...forecastItems.map((item) => ({ name: item.month, sales: item.predicted, type: 'Forecast' }))
    ];

    const abcSummary = abc?.summary ?? {};
    const abcChartData = [
        { name: 'Class A (Top 80%)', value: abcSummary.A ?? 0 },
        { name: 'Class B (Next 15%)', value: abcSummary.B ?? 0 },
        { name: 'Class C (Bottom 5%)', value: abcSummary.C ?? 0 }
    ];

    return (
        <div className="p-6 space-y-6">
            <h1 className="text-3xl font-bold">Advanced Analytics & BI</h1>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Sales Forecast (Predictive AI)</CardTitle>
                    </CardHeader>
                    <CardContent className="h-[300px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={forecastChartData}>
                                <CartesianGrid strokeDasharray="3 3" />
                                <XAxis dataKey="name" tickFormatter={(v: any) => translate(String(v))} />
                                <YAxis />
                                <Tooltip />
                                <Legend />
                                <Line type="monotone" name={translate('Sales')} dataKey="sales" stroke="#0F8F84" strokeWidth={2} />
                            </LineChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Customer Segmentation (ABC Analysis)</CardTitle>
                    </CardHeader>
                    <CardContent className="h-[300px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie
                                    data={abcChartData}
                                    cx="50%"
                                    cy="50%"
                                    labelLine={false}
                                    label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`}
                                    outerRadius={80}
                                    fill="#0F8F84"
                                    dataKey="value"
                                >
                                    {abcChartData.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip />
                            </PieChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Salesman Productivity Matrix</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4">
                        {scores.map((salesman) => (
                            <div key={salesman.id} className="flex items-center justify-between p-4 border rounded-lg">
                                <div>
                                    <h3 className="font-bold">{salesman.name}</h3>
                                    <p className="text-sm text-muted-foreground">
                                        Visits: {salesman.metrics?.visits ?? 0} | Orders: {salesman.metrics?.orderCount ?? 0} | Sales: AED {(salesman.metrics?.totalSales ?? 0).toLocaleString()}
                                    </p>
                                </div>
                                <div className="text-right">
                                    <div className="text-2xl font-bold text-blue-600">{salesman.score}/100</div>
                                    <div className="text-xs text-muted-foreground">Productivity Score</div>
                                </div>
                            </div>
                        ))}
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
