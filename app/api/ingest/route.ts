import { NextResponse } from 'next/server';
import YouTube from 'youtube-sr';
import { createClient } from '@supabase/supabase-js';
import { YoutubeTranscript } from 'youtube-transcript';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Initialize Supabase
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
    let playlistUrl, apiKey, manualTranscript;
    try {
        const body = await req.json();
        playlistUrl = body.playlistUrl;
        apiKey = body.apiKey;
        manualTranscript = body.manualTranscript;
    } catch (e) {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    // playlistUrl can be a playlist URL OR a single video URL. Let's rename it conceptually.
    const inputUrl = playlistUrl;

    if (!inputUrl || !apiKey) {
        return NextResponse.json({ error: 'URL and API Key are required' }, { status: 400 });
    }

    // 1. Fetch Items (Video or Playlist)
    let videos = [];
    try {
        console.log(`Processing input: ${inputUrl}`);

        // Check if it's a playlist
        const isPlaylist = inputUrl.includes('list=');

        if (isPlaylist) {
            // Try to extract ID first
            const playlistIdMatch = inputUrl.match(/[?&]list=([^#\&\?]+)/);
            const playlistId = playlistIdMatch ? playlistIdMatch[1] : inputUrl;
            console.log(`Fetching playlist ID: ${playlistId}`);
            const playlist = await YouTube.getPlaylist(playlistId, { limit: 50 });
            videos = playlist.videos;
            console.log(`Fetched ${videos.length} videos from playlist.`);
        } else {
            // Assume it's a single video
            // Extract Video ID - robust regex for various formats
            const videoIdMatch = inputUrl.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/))([^#\&\?]{11})/);
            const videoId = videoIdMatch ? videoIdMatch[1] : null;

            if (!videoId) {
                throw new Error(`Could not extract video ID from URL: ${inputUrl}`);
            }

            console.log(`Fetching single video ID: ${videoId}`);

            // Use oEmbed for reliable metadata fetching without scraping libraries
            const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;
            const response = await fetch(oembedUrl);

            if (!response.ok) {
                throw new Error(`Failed to fetch video metadata: ${response.statusText}`);
            }

            const data = await response.json();

            if (data) {
                videos = [{
                    id: videoId,
                    title: data.title,
                    url: `https://www.youtube.com/watch?v=${videoId}`,
                    thumbnail: { url: data.thumbnail_url }
                }];
                console.log(`Fetched single video: ${data.title}`);
            }
        }
    } catch (e: any) {
        console.error('Fetch error:', e);
        return NextResponse.json({ error: `Failed to fetch content: ${e.message}` }, { status: 400 });
    }

    const results = [];
    const genAI = new GoogleGenerativeAI(apiKey);
    const embeddingModel = genAI.getGenerativeModel({ model: "text-embedding-004" });

    // Process each video
    for (const video of videos) {
        const videoId = video.id;
        if (!videoId) continue;

        // Check if video already exists in DB
        const { data: existingVideo } = await supabase
            .from('videos')
            .select('id')
            .eq('youtube_id', videoId)
            .single();

        if (existingVideo) {
            // If manual transcript is provided, we assume the user wants to fix/overwrite the data.
            if (manualTranscript && videos.length === 1) {
                console.log(`Overwriting existing video ${videoId} with manual transcript.`);
                // Delete existing video (cascade should handle segments, but let's be safe)
                await supabase.from('video_segments').delete().eq('video_id', existingVideo.id);
                await supabase.from('videos').delete().eq('id', existingVideo.id);
            } else {
                results.push({ title: video.title, status: 'Skipped (Already exists)' });
                continue;
            }
        }

        // 2. Fetch Transcript
        let transcriptItems = [];

        // Use manual transcript if provided and it's a single video (videos.length === 1)
        if (manualTranscript && videos.length === 1) {
            console.log('Using manual transcript');
            // Create a dummy item with the full text
            // Ideally we should split this, but for embedding search, chunks are fine.
            // We'll split by newlines or periods to simulate items
            const lines = manualTranscript.split(/[\n。]/).filter((l: string) => l.trim().length > 0);
            transcriptItems = lines.map((line: string, index: number) => ({
                text: line,
                offset: index * 5000, // Fake timestamps (5s per line)
                duration: 5000
            }));
        } else {
            try {
                transcriptItems = await YoutubeTranscript.fetchTranscript(videoId, { lang: 'ja' });
            } catch (e) {
                try {
                    transcriptItems = await YoutubeTranscript.fetchTranscript(videoId);
                } catch (e2) {
                    results.push({ title: video.title, status: 'Failed (No Transcript)' });
                    continue;
                }
            }
        }

        if (!transcriptItems || transcriptItems.length === 0) {
            results.push({ title: video.title, status: 'Failed (Empty Transcript)' });
            continue;
        }

        // 3. Insert Video Metadata
        const { data: insertedVideo, error: insertError } = await supabase
            .from('videos')
            .insert({
                youtube_id: videoId,
                title: video.title,
                description: video.url, // youtube-sr doesn't give full desc in playlist view usually
                thumbnail_url: video.thumbnail?.url || '',
                published_at: new Date().toISOString(), // youtube-sr might give uploadedAt string, but let's use now for simplicity or parse it if needed
            })
            .select()
            .single();

        if (insertError) {
            console.error('DB Insert Error:', insertError);
            results.push({ title: video.title, status: 'Failed (DB Error)' });
            continue;
        }

        // 4. Process Segments & Embeddings
        // Group transcript into chunks (e.g., every 30-60 seconds or by sentence count)
        // For simplicity, let's chunk by character count (~500 chars) or item count

        let currentChunk = "";
        let startTime = transcriptItems[0].offset / 1000;
        let endTime = 0;

        const segmentsToInsert = [];

        for (let i = 0; i < transcriptItems.length; i++) {
            const item = transcriptItems[i];
            currentChunk += item.text + " ";
            endTime = (item.offset + item.duration) / 1000;

            // If chunk is long enough or last item
            if (currentChunk.length > 300 || i === transcriptItems.length - 1) {
                // Generate Embedding
                try {
                    console.log(`Generating embedding for chunk length: ${currentChunk.length}`);
                    const embeddingResult = await embeddingModel.embedContent(currentChunk);
                    const embedding = embeddingResult.embedding.values;

                    segmentsToInsert.push({
                        video_id: insertedVideo.id,
                        content: currentChunk.trim(),
                        start_time: startTime,
                        end_time: endTime,
                        embedding: embedding
                    });
                    console.log('Embedding generated successfully');

                    // Reset for next chunk
                    if (i < transcriptItems.length - 1) {
                        startTime = (transcriptItems[i + 1].offset) / 1000;
                    }
                    currentChunk = "";
                } catch (embedError: any) {
                    console.error('Embedding Error:', embedError.message);
                }
            }
        }

        if (segmentsToInsert.length > 0) {
            const { error: segError } = await supabase.from('video_segments').insert(segmentsToInsert);
            if (segError) {
                console.error('Segment Insert Error:', segError);
                results.push({ title: video.title, status: 'Failed (Segment DB Error)' });
            } else {
                results.push({ title: video.title, status: 'Success' });
            }
        } else {
            results.push({ title: video.title, status: 'Failed (No Segments)' });
        }
    }

    return NextResponse.json({ results });
}
