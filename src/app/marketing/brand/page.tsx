'use client';

import React from 'react';
import { Card, CardContent } from '@/components/ui/Card';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { StatBar, StatTile } from '@/components/dashboard/StatBar';
import { ChartCard } from '@/components/ui/ChartCard';
import { BarChart } from '@/components/charts/BarChart';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusPill } from '@/components/ui/StatusPill';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/Alert';
import { Sparkles, ThumbsUp, ThumbsDown, Minus, Globe, Megaphone } from 'lucide-react';
import { useDashboardQuery } from '@/hooks/useDashboardQuery';

interface BrandMention {
    id: string;
    source: string;
    platform: string;
    content: string;
    sentiment: string;
    reach: number;
    author: string;
    mentioned_at: string;
}

export default function BrandPage() {
    const { data, isLoading, error, isFetching, refetch } = useDashboardQuery<{ rows: BrandMention[] }>(
        ['marketing-brand-mentions'],
        '/api/marketing/data/brand_mentions?order=mentioned_at.desc&limit=50',
    );
    const mentions = data?.rows ?? [];

    const positive = mentions.filter(m => m.sentiment === 'positive').length;
    const neutral = mentions.filter(m => m.sentiment === 'neutral').length;
    const negative = mentions.filter(m => m.sentiment === 'negative').length;
    const totalReach = mentions.reduce((s, m) => s + (m.reach || 0), 0);

    const sentimentIcon = (s: string) => s === 'positive' ? <ThumbsUp className="w-3 h-3" /> : s === 'negative' ? <ThumbsDown className="w-3 h-3" /> : <Minus className="w-3 h-3" />;
    const sentimentVariant = (s: string): 'success' | 'danger' | 'neutral' => s === 'positive' ? 'success' : s === 'negative' ? 'danger' : 'neutral';

    if (isLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Spinner size="md" label="Татаж байна..." />
            </div>
        );
    }

    return (
        <div>
            <PageHeader
                title="Брэнд мониторинг"
                subtitle="Брэндийн дурдагдал болон сэтгэгдэл"
            />

            {error && !data ? (
                <Alert variant="danger">
                    <AlertTitle>Брэндийн дурдагдал татахад алдаа гарлаа</AlertTitle>
                    <AlertDescription>{error.message}</AlertDescription>
                    <Button variant="secondary" size="sm" className="mt-1 self-start" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
                </Alert>
            ) : (
                <div className="space-y-6">
                    <StatBar columns={4} className="mb-0">
                        <StatTile emphasis label="Нийт дурдагдал" value={mentions.length} />
                        <StatTile label="Эерэг" value={positive} />
                        <StatTile label="Сөрөг" value={<span className={negative > 0 ? 'text-status-danger' : undefined}>{negative}</span>} />
                        <StatTile label="Хүрэлт" value={totalReach.toLocaleString()} />
                    </StatBar>

                    {/* Sentiment distribution */}
                    {mentions.length > 0 && (
                        <ChartCard
                            title="Сэтгэгдлийн хуваарилалт"
                            subtitle={`Эерэг ${Math.round((positive / mentions.length) * 100)}% · Төвийг сахисан ${Math.round((neutral / mentions.length) * 100)}% · Сөрөг ${Math.round((negative / mentions.length) * 100)}%`}
                            height={140}
                        >
                            <BarChart
                                data={[{ label: 'Сэтгэгдэл', positive, neutral, negative }]}
                                xKey="label"
                                series={[
                                    { key: 'positive', name: 'Эерэг' },
                                    { key: 'neutral', name: 'Төвийг сахисан' },
                                    { key: 'negative', name: 'Сөрөг' },
                                ]}
                                horizontal
                                stacked
                                tone="mono"
                                valueFormatter={(v) => v.toLocaleString()}
                            />
                        </ChartCard>
                    )}

                    {/* Mentions List */}
                    {mentions.length === 0 ? (
                        <EmptyState
                            icon={<Sparkles className="w-7 h-7" />}
                            title="Мэдээлэл байхгүй"
                            description="Брэндийн дурдагдлын мэдээлэл энд харагдана."
                        />
                    ) : (
                        <Card>
                            <CardContent className="p-0">
                                <div className="divide-y divide-border">
                                    {mentions.map(m => (
                                        <div key={m.id} className="p-4 hover:bg-surface-2/40 transition-colors">
                                            <div className="flex items-start justify-between">
                                                <div className="flex-1">
                                                    <div className="flex items-center gap-2 mb-1">
                                                        <Globe className="w-3 h-3 text-muted-foreground/70" />
                                                        <span className="text-xs text-muted-foreground">{m.source}</span>
                                                        <StatusPill variant={sentimentVariant(m.sentiment)}>
                                                            {sentimentIcon(m.sentiment)}
                                                            {m.sentiment === 'positive' ? 'Эерэг' : m.sentiment === 'negative' ? 'Сөрөг' : 'Төвийг сахисан'}
                                                        </StatusPill>
                                                    </div>
                                                    <p className="text-sm text-foreground line-clamp-2">{m.content}</p>
                                                    {m.author && <p className="text-xs text-muted-foreground/70 mt-1">— {m.author}</p>}
                                                </div>
                                                <span className="text-xs text-muted-foreground/70 ml-4">{new Date(m.mentioned_at).toLocaleDateString('mn-MN')}</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </CardContent>
                        </Card>
                    )}
                </div>
            )}
        </div>
    );
}
