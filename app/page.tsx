'use client';

import React, { useState, useRef, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Upload, Play, Pause, Scissors, Zap, Clock, ChevronRight, Activity, CheckCircle, Video, Database } from 'lucide-react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { motion, AnimatePresence } from 'framer-motion';
import type { VideoPlayerRef } from './components/VideoPlayer';

const VideoPlayer = dynamic(() => import('./components/VideoPlayer'), { ssr: false });

// Types
type SegmentType = 'practical' | 'lecture' | 'other';

interface Segment {
  id: string;
  start: number; // seconds
  end: number;
  type: SegmentType;
  label: string;
  description?: string;
}

// Mock Data
const MOCK_SEGMENTS: Segment[] = [
  { id: '1', start: 65, end: 320, type: 'lecture', label: '導入 & 理論', description: '本日のセッション構成の概要' },
  { id: '2', start: 350, end: 890, type: 'practical', label: 'ウォーミングアップ', description: '動的ストレッチと可動域の確認' },
  { id: '3', start: 920, end: 1500, type: 'lecture', label: 'バイオメカニクス解説', description: 'スクワットにおけるレバレッジの理解' },
  { id: '4', start: 1550, end: 2400, type: 'practical', label: 'スクワット実技', description: 'バーの担ぎ方と足の位置' },
  { id: '5', start: 2450, end: 3000, type: 'practical', label: 'デッドリフト バリエーション', description: 'コンベンショナル vs スモウ' },
];

function cn(...inputs: (string | undefined | null | false)[]) {
  return twMerge(clsx(inputs));
}

const formatTime = (seconds: number) => {
  const date = new Date(seconds * 1000);
  const hh = date.getUTCHours();
  const mm = date.getUTCMinutes();
  const ss = date.getUTCSeconds();
  if (hh) {
    return `${hh}:${mm.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`;
  }
  return `${mm}:${ss.toString().padStart(2, '0')}`;
};

export default function Home() {
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [inputUrl, setInputUrl] = useState('');
  const [playlistUrl, setPlaylistUrl] = useState('');
  const [manualTranscript, setManualTranscript] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [showIngestModal, setShowIngestModal] = useState(false);
  const [isIngesting, setIsIngesting] = useState(false);
  const [ingestResults, setIngestResults] = useState<any[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(0); // 0 to 1
  const [duration, setDuration] = useState(0);
  const [currentSegment, setCurrentSegment] = useState<Segment | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const playerRef = useRef<VideoPlayerRef>(null);

  useEffect(() => {
    // Load API key from local storage
    const storedKey = localStorage.getItem('gemini_api_key');
    if (storedKey) setApiKey(storedKey);
  }, []);

  const handleSaveApiKey = (key: string) => {
    setApiKey(key);
    localStorage.setItem('gemini_api_key', key);
    setShowApiKeyInput(false);
  };

  const handleUpload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputUrl) return;
    setVideoUrl(inputUrl);
    setSegments([]);
    setPlayed(0);
    setError(null);
  };

  const handleIngestPlaylist = async () => {
    if (!apiKey) {
      setShowApiKeyInput(true);
      return;
    }
    setIsIngesting(true);
    setIngestResults([]);

    try {
      const response = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlistUrl, apiKey, manualTranscript }),
      });
      const data = await response.json();
      if (data.results) {
        setIngestResults(data.results);
      } else {
        setError(data.error || 'Ingest failed');
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setIsIngesting(false);
    }
  };

  const handleAnalyze = async () => {
    if (!apiKey) {
      setShowApiKeyInput(true);
      return;
    }

    setIsAnalyzing(true);
    setError(null);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: videoUrl, apiKey }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Analysis failed');
      }

      // Assign unique IDs if missing
      const processedSegments = data.segments.map((s: any, i: number) => ({
        ...s,
        id: s.id || `seg-${i}`,
      }));

      setSegments(processedSegments);
    } catch (err: any) {
      setError(err.message);
      if (err.message.includes('API Key')) {
        setShowApiKeyInput(true);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery || !apiKey) {
      if (!apiKey) setShowApiKeyInput(true);
      return;
    }

    setIsSearching(true);
    setSearchResults([]);
    setError(null);

    try {
      const response = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: searchQuery, apiKey }),
      });
      const data = await response.json();
      if (data.results) {
        setSearchResults(data.results);
      } else {
        setError(data.error || 'Search failed');
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setIsSearching(false);
    }
  };

  const playSegment = (videoUrl: string, startTime: number) => {
    setVideoUrl(videoUrl);
    // Small delay to allow player to load new URL if needed
    setTimeout(() => {
      handleSeek(startTime);
      setPlaying(true);
    }, 500);
  };

  const handleSeek = (seconds: number) => {
    playerRef.current?.seekTo(seconds);
    setPlaying(true);
  };

  const handleProgress = (state: { played: number; playedSeconds: number; loaded: number; loadedSeconds: number }) => {
    setPlayed(state.played);

    // Find current segment
    const current = segments.find(s => state.playedSeconds >= s.start && state.playedSeconds <= s.end);
    setCurrentSegment(current || null);
  };

  return (
    <div className="min-h-screen bg-background text-white font-sans selection:bg-primary/30">
      {/* API Key Modal */}
      {showApiKeyInput && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-surface border border-white/10 p-6 rounded-2xl max-w-md w-full shadow-2xl">
            <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
              <Zap className="w-5 h-5 text-yellow-500" />
              API設定
            </h3>
            <p className="text-sm text-gray-400 mb-4">
              動画の解析にはGoogle Gemini APIキーが必要です（無料枠で利用可能）。
              <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline ml-1">
                キーを取得する &rarr;
              </a>
            </p>
            <input
              type="password"
              placeholder="AIzaSy..."
              className="w-full bg-background border border-white/10 rounded-lg px-4 py-3 mb-4 focus:outline-none focus:border-primary"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowApiKeyInput(false)}
                className="px-4 py-2 text-sm text-gray-400 hover:text-white"
              >
                キャンセル
              </button>
              <button
                onClick={() => handleSaveApiKey(apiKey)}
                className="px-6 py-2 bg-primary text-white rounded-lg font-medium hover:bg-blue-600"
              >
                保存して解析
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ingest Modal */}
      {showIngestModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-surface border border-white/10 p-6 rounded-2xl max-w-lg w-full shadow-2xl max-h-[80vh] flex flex-col">
            <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
              <Database className="w-5 h-5 text-blue-400" />
              動画・プレイリスト取り込み
            </h3>
            <p className="text-sm text-gray-400 mb-4">
              YouTubeの動画URLを入力し、Glarityなどで取得した文字起こしテキストを貼り付けてください。<br />
              ※プレイリストURLの場合は自動取得を試みます。
            </p>
            <input
              type="text"
              placeholder="https://youtube.com/watch?v=..."
              className="w-full bg-background border border-white/10 rounded-lg px-4 py-3 mb-4 focus:outline-none focus:border-primary"
              value={playlistUrl}
              onChange={(e) => setPlaylistUrl(e.target.value)}
            />

            <textarea
              placeholder="ここに文字起こしテキストを貼り付け（オプション）&#13;&#10;※動画URL単体の場合のみ有効です"
              className="w-full h-32 bg-background border border-white/10 rounded-lg px-4 py-3 mb-4 focus:outline-none focus:border-primary resize-none text-sm"
              value={manualTranscript}
              onChange={(e) => setManualTranscript(e.target.value)}
            />

            {ingestResults.length > 0 && (
              <div className="flex-1 overflow-y-auto bg-black/30 rounded-lg p-3 mb-4 text-xs font-mono space-y-1">
                {ingestResults.map((res, i) => (
                  <div key={i} className={cn("flex justify-between",
                    res.status === 'Success' ? 'text-green-400' :
                      res.status.includes('Skipped') ? 'text-yellow-400' : 'text-red-400'
                  )}>
                    <span className="truncate max-w-[70%]">{res.title}</span>
                    <span>{res.status}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 mt-auto">
              <button
                onClick={() => setShowIngestModal(false)}
                className="px-4 py-2 text-sm text-gray-400 hover:text-white"
              >
                閉じる
              </button>
              <button
                onClick={handleIngestPlaylist}
                disabled={isIngesting}
                className="px-6 py-2 bg-primary text-white rounded-lg font-medium hover:bg-blue-600 disabled:opacity-50 flex items-center gap-2"
              >
                {isIngesting && <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                {isIngesting ? '解析中...' : '取り込み開始'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="h-16 border-b border-white/10 flex items-center px-6 glass sticky top-0 z-50">
        <div className="flex items-center gap-2 text-primary font-bold text-xl">
          <Activity className="w-6 h-6" />
          <span>TrainerCut</span>
        </div>
        <div className="ml-auto flex items-center gap-4">
          <button
            onClick={() => setShowIngestModal(true)}
            className="text-xs bg-surface hover:bg-surface-hover px-3 py-1.5 rounded-full border border-white/5 transition-colors flex items-center gap-2"
          >
            <Database className="w-3 h-3" />
            DB取り込み
          </button>
          <button
            onClick={() => setShowApiKeyInput(true)}
            className="text-xs bg-surface hover:bg-surface-hover px-3 py-1.5 rounded-full border border-white/5 transition-colors"
          >
            {apiKey ? 'APIキー設定済み' : 'APIキー未設定'}
          </button>
          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-primary to-secondary"></div>
        </div>
      </header>

      <main className="pt-24 pb-20 px-6 max-w-7xl mx-auto">

        {/* AI Search Section - Prominently placed at the top */}
        <section className="mb-12">
          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold mb-4 bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-purple-400">
              AI動画ソムリエ
            </h2>
            <p className="text-gray-400">
              あなたの質問に合わせて、ライブラリから最適な動画シーンを提案します。
            </p>
          </div>

          <form onSubmit={handleSearch} className="max-w-2xl mx-auto relative mb-12">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="例：腰痛に効くストレッチを教えて、呼吸の基本を知りたい..."
              className="w-full bg-surface border border-white/10 rounded-2xl px-6 py-4 pr-16 text-lg focus:outline-none focus:border-primary shadow-2xl shadow-blue-900/10"
            />
            <button
              type="submit"
              disabled={isSearching}
              className="absolute right-2 top-2 bottom-2 aspect-square bg-primary hover:bg-primary-hover rounded-xl flex items-center justify-center transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSearching ? (
                <Activity className="w-6 h-6 animate-spin" />
              ) : (
                <Zap className="w-6 h-6" />
              )}
            </button>
          </form>

          {/* Search Results */}
          {searchResults.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
              <AnimatePresence>
                {searchResults.map((result, index) => (
                  <motion.div
                    key={index}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ delay: index * 0.1 }}
                    className="group bg-surface border border-white/10 rounded-2xl overflow-hidden hover:border-primary/50 transition-all cursor-pointer"
                    onClick={() => playSegment(result.video_url || `https://www.youtube.com/watch?v=${result.youtube_id}`, result.start_time)}
                  >
                    <div className="aspect-video bg-black/50 relative">
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Play className="w-12 h-12 text-white/50 group-hover:text-white transition-colors" />
                      </div>
                      <div className="absolute bottom-2 right-2 bg-black/80 px-2 py-1 rounded text-xs">
                        {Math.floor(result.start_time / 60)}:{String(Math.floor(result.start_time % 60)).padStart(2, '0')}
                      </div>
                    </div>
                    <div className="p-4">
                      <h3 className="font-bold text-sm mb-2 line-clamp-2 text-gray-200 group-hover:text-primary transition-colors">
                        {result.video_title || '動画タイトル'}
                      </h3>
                      <p className="text-xs text-gray-400 line-clamp-3">
                        {result.content}
                      </p>
                      <div className="mt-3 flex items-center gap-2 text-xs text-blue-400">
                        <Activity className="w-3 h-3" />
                        マッチ度: {Math.round(result.similarity * 100)}%
                      </div>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </section>

        <div className="grid lg:grid-cols-3 gap-8">
          {/* Main Content - Video Player */}
          <div className="lg:col-span-2 space-y-6">

            {/* Input Section */}
            {!videoUrl && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="glass p-8 rounded-2xl text-center space-y-6 border-dashed border-2 border-white/10 hover:border-primary/50 transition-colors"
              >
                <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
                  <Video className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold mb-2">トレーニング動画をアップロード</h2>
                  <p className="text-gray-400 max-w-md mx-auto">
                    YouTubeのURLを貼り付けるか、ファイルをアップロードして、実技と講義のセグメントを自動検出します。
                  </p>
                </div>

                <form onSubmit={handleUpload} className="max-w-lg mx-auto flex gap-2">
                  <input
                    type="text"
                    placeholder="https://youtube.com/..."
                    className="flex-1 bg-background border border-white/10 rounded-lg px-4 py-3 focus:outline-none focus:border-primary transition-colors"
                    value={inputUrl}
                    onChange={(e) => setInputUrl(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="bg-primary hover:bg-blue-500 text-white px-6 py-3 rounded-lg font-medium transition-all shadow-lg shadow-primary/20"
                  >
                    読み込む
                  </button>
                </form>

                <div className="text-sm text-gray-500">
                  デモを試す: <button onClick={() => { setInputUrl('https://www.youtube.com/watch?v=qxlNfQ-4CLI'); }} className="text-primary hover:underline">サンプル動画を読み込む</button>
                </div>
              </motion.div>
            )}

            {/* Player Section */}
            {videoUrl && (
              <div className="space-y-4">
                <div className="relative aspect-video bg-black rounded-2xl overflow-hidden shadow-2xl border border-white/10 group">
                  <VideoPlayer
                    ref={playerRef}
                    url={videoUrl}
                    width="100%"
                    height="100%"
                    playing={playing}
                    controls
                    onProgress={handleProgress}
                    onReady={() => setDuration(playerRef.current?.getDuration() || 0)}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                  />

                  {/* Overlay for analysis prompt */}
                  {segments.length === 0 && !isAnalyzing && (
                    <div className="absolute inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-10">
                      <button
                        onClick={handleAnalyze}
                        className="group relative bg-white text-black px-8 py-4 rounded-full font-bold text-lg hover:scale-105 transition-transform flex items-center gap-3"
                      >
                        <Zap className="w-5 h-5 text-yellow-500 fill-yellow-500" />
                        コンテンツを分析
                        <div className="absolute inset-0 rounded-full bg-white/20 animate-ping" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Timeline Visualization */}
                {segments.length > 0 && (
                  <div className="glass p-4 rounded-xl space-y-2">
                    <div className="flex justify-between text-xs text-gray-400 font-mono mb-1">
                      <span>00:00</span>
                      <span>{formatTime(duration)}</span>
                    </div>
                    <div className="relative h-8 bg-surface rounded-full overflow-hidden cursor-pointer group"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const x = e.clientX - rect.left;
                        const percent = x / rect.width;
                        handleSeek(percent * duration);
                      }}
                    >
                      {/* Background Track */}
                      <div className="absolute inset-0 bg-white/5" />

                      {/* Segments */}
                      {segments.map((seg) => (
                        <div
                          key={seg.id}
                          className={cn(
                            "absolute top-0 bottom-0 opacity-80 hover:opacity-100 transition-opacity",
                            seg.type === 'practical' ? "bg-accent-practical" : "bg-accent-lecture"
                          )}
                          style={{
                            left: `${(seg.start / duration) * 100}%`,
                            width: `${((seg.end - seg.start) / duration) * 100}%`
                          }}
                          title={`${seg.label} (${seg.type === 'practical' ? '実技' : '講義'})`}
                        />
                      ))}

                      {/* Playhead */}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_10px_white] z-10 pointer-events-none transition-all duration-100"
                        style={{ left: `${played * 100}%` }}
                      />
                    </div>

                    <div className="flex gap-4 mt-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded-full bg-accent-practical" />
                        <span className="text-gray-300">実技</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded-full bg-accent-lecture" />
                        <span className="text-gray-300">講義 / 理論</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
