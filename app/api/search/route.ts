import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Initialize Supabase
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
    try {
        const { query, apiKey } = await req.json();

        if (!query || !apiKey) {
            return NextResponse.json({ error: 'Query and API Key are required' }, { status: 400 });
        }

        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
        const embeddingModel = genAI.getGenerativeModel({ model: "text-embedding-004" });

        // 1. Expand Query using Gemini
        // This helps match short queries like "腰痛" to rich descriptions in the video
        const expansionPrompt = `
      You are an expert fitness video search assistant.
      The user is searching for: "${query}"
      
      Generate a comprehensive search query that includes:
      - Related anatomical terms (e.g., if "back pain", include "lumbar", "spine")
      - Specific movements or exercises (e.g., "stretch", "mobility", "strengthening")
      - Synonyms and related concepts in Japanese.
      
      Output ONLY the expanded search query string, nothing else.
    `;

        let expandedQuery = query;
        try {
            const expansionResult = await model.generateContent(expansionPrompt);
            const expansionText = expansionResult.response.text();
            if (expansionText) {
                expandedQuery = `${query} ${expansionText.trim()}`;
                console.log(`Original Query: ${query}`);
                console.log(`Expanded Query: ${expandedQuery}`);
            }
        } catch (e) {
            console.warn('Query expansion failed, using original query', e);
        }

        // 2. Generate Embedding for the Expanded Query
        const embeddingResult = await embeddingModel.embedContent(expandedQuery);
        const embedding = embeddingResult.embedding.values;

        // 3. Search in Supabase using vector similarity
        const { data: segments, error } = await supabase.rpc('match_video_segments', {
            query_embedding: embedding,
            match_threshold: 0.4, // Lowered slightly to allow more semantic matches
            match_count: 10 // Increased count to get more candidates
        });

        if (error) {
            console.error('Supabase Search Error:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        return NextResponse.json({ results: segments });

    } catch (error: any) {
        console.error('Search error:', error);
        return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
    }
}
