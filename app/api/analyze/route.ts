import { NextResponse } from 'next/server';
import { YoutubeTranscript } from 'youtube-transcript';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Helper to extract video ID
function getVideoId(url: string) {
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
    const match = url.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
}

export async function POST(req: Request) {
    try {
        const { url, apiKey } = await req.json();

        if (!url) {
            return NextResponse.json({ error: 'URL is required' }, { status: 400 });
        }

        if (!apiKey) {
            return NextResponse.json({ error: 'API Key is required' }, { status: 400 });
        }

        const videoId = getVideoId(url);
        if (!videoId) {
            return NextResponse.json({ error: 'Invalid YouTube URL' }, { status: 400 });
        }

        // 1. Fetch Transcript
        let transcriptItems;
        console.log(`Fetching transcript for videoId: ${videoId}`);

        try {
            // Try fetching default (likely auto-generated or Japanese if default)
            transcriptItems = await YoutubeTranscript.fetchTranscript(videoId, { lang: 'ja' });
        } catch (e) {
            console.log('Japanese transcript failed, trying default/auto');
            try {
                transcriptItems = await YoutubeTranscript.fetchTranscript(videoId);
            } catch (e2) {
                console.log('Default transcript failed, trying English');
                try {
                    transcriptItems = await YoutubeTranscript.fetchTranscript(videoId, { lang: 'en' });
                } catch (e3) {
                    console.error('All transcript fetch attempts failed:', e3);
                    return NextResponse.json({ error: 'Could not fetch transcript. Please ensure the video has captions (CC) enabled.' }, { status: 400 });
                }
            }
        }

        if (!transcriptItems || transcriptItems.length === 0) {
            return NextResponse.json({ error: 'Transcript is empty.' }, { status: 400 });
        }

        console.log(`Transcript found: ${transcriptItems.length} items`);

        // Combine transcript for AI context (limit length to avoid token limits if necessary, though Gemini 1.5 Flash has huge context)
        // We'll group text by roughly 30-second chunks to keep timestamps manageable for the AI, or just pass the raw list.
        // For better accuracy, let's pass a simplified version.
        const fullText = transcriptItems.map(item => `[${Math.floor(item.offset / 1000)}s] ${item.text}`).join('\n');
        console.log(`Full text length: ${fullText.length}, Preview: ${fullText.substring(0, 100)}`);

        // 2. Analyze with Gemini (Direct REST API)
        const prompt = `
      You are an expert personal trainer and video editor.
      Analyze the following YouTube video transcript and segment it into "Practical" (実技 - exercises, movements, form checks) and "Lecture" (講義 - theory, explanation, intro/outro).
      
      Return a JSON array of segments. Each segment must have:
      - type: "practical" or "lecture"
      - start: start time in seconds (number)
      - end: end time in seconds (number)
      - label: A short, descriptive title in Japanese (max 20 chars)
      - description: A brief summary of the content in Japanese (max 60 chars)

      Rules:
      - Merge adjacent segments of the same type if they are about the same topic.
      - Ignore very short segments (< 30 seconds) unless critical.
      - Ensure the entire video duration is covered roughly, but focus on meaningful parts.
      - Output ONLY valid JSON. No markdown formatting.

      Transcript:
      ${fullText.substring(0, 50000)} // Limit char count just in case, though Flash handles more.
    `;

        try {
            // Step 1: List available models to find a working one
            let modelName = "gemini-1.5-flash"; // Default fallback
            try {
                const listModelsUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
                const listResponse = await fetch(listModelsUrl);
                if (listResponse.ok) {
                    const listData = await listResponse.json();
                    // Find a model that supports generateContent and is preferably flash or pro
                    const supportedModel = listData.models?.find((m: any) =>
                        m.supportedGenerationMethods?.includes("generateContent") &&
                        (m.name.includes("flash") || m.name.includes("pro"))
                    );
                    if (supportedModel) {
                        // m.name comes as "models/gemini-1.5-flash", we need just the name for some endpoints or full for others.
                        // The generateContent endpoint expects "models/MODEL_NAME:generateContent"
                        // If the name already has "models/", we can use it directly in the URL construction below if we handle it right.
                        // Actually, the API URL format is .../v1beta/models/MODEL_ID:generateContent
                        // supportedModel.name is usually "models/gemini-1.5-flash"
                        modelName = supportedModel.name.replace("models/", "");
                        console.log("Selected model:", modelName);
                    }
                }
            } catch (e) {
                console.warn("Failed to list models, using default:", e);
            }

            const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [{
                        parts: [{ text: prompt }]
                    }]
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                console.error('Gemini REST API Error:', JSON.stringify(errorData, null, 2));
                throw new Error(`Gemini API Error: ${response.status} ${response.statusText} - ${errorData.error?.message || 'Unknown error'}`);
            }

            const data = await response.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

            if (!text) {
                throw new Error('No text returned from Gemini API');
            }

            // Clean up markdown code blocks if present
            const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();

            try {
                const segments = JSON.parse(jsonStr);
                return NextResponse.json({ segments, usedModel: modelName });
            } catch (e) {
                console.error('Failed to parse AI response', text);
                return NextResponse.json({ error: 'AI response was not valid JSON' }, { status: 500 });
            }

        } catch (aiError: any) {
            console.error('Gemini API Error:', aiError);
            return NextResponse.json({ error: aiError.message }, { status: 500 });
        }

    } catch (error: any) {
        console.error('Analysis error:', error);
        return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
    }
}
