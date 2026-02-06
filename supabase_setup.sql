-- Enable the pgvector extension to work with embedding vectors
create extension if not exists vector;

-- Create a table to store video metadata
create table videos (
  id bigint primary key generated always as identity,
  youtube_id text not null unique,
  title text,
  description text,
  thumbnail_url text,
  published_at timestamp with time zone,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Create a table to store transcript segments and their embeddings
create table video_segments (
  id bigint primary key generated always as identity,
  video_id bigint references videos(id) on delete cascade,
  content text,
  start_time float,
  end_time float,
  embedding vector(768), -- Gemini 1.5 Flash/Pro embedding dimension is usually 768
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Create a function to search for similar segments
create or replace function match_video_segments (
  query_embedding vector(768),
  match_threshold float,
  match_count int
)
returns table (
  id bigint,
  video_id bigint,
  content text,
  start_time float,
  end_time float,
  similarity float,
  video_title text,
  video_youtube_id text
)
language plpgsql
as $$
begin
  return query;
  select
    video_segments.id,
    video_segments.video_id,
    video_segments.content,
    video_segments.start_time,
    video_segments.end_time,
    1 - (video_segments.embedding <=> query_embedding) as similarity,
    videos.title as video_title,
    videos.youtube_id as video_youtube_id
  from video_segments
  join videos on videos.id = video_segments.video_id
  where 1 - (video_segments.embedding <=> query_embedding) > match_threshold
  order by video_segments.embedding <=> query_embedding
  limit match_count;
end;
$$;
