'use client';

import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import ReactPlayer from 'react-player';

interface VideoPlayerProps {
    url: string;
    playing: boolean;
    onProgress: (state: any) => void;
    onReady: () => void;
    onPlay: () => void;
    onPause: () => void;
    width: string;
    height: string;
    controls?: boolean;
}

export interface VideoPlayerRef {
    seekTo: (seconds: number) => void;
    getDuration: () => number;
}

const VideoPlayer = forwardRef<VideoPlayerRef, VideoPlayerProps>((props, ref) => {
    const playerRef = useRef<any>(null);

    useImperativeHandle(ref, () => ({
        seekTo: (seconds: number) => {
            if (playerRef.current?.seekTo) {
                playerRef.current.seekTo(seconds);
            } else {
                console.warn('ReactPlayer: seekTo method not found on ref', playerRef.current);
            }
        },
        getDuration: () => {
            return playerRef.current?.getDuration ? playerRef.current.getDuration() : 0;
        }
    }));

    return (
        <ReactPlayer
            ref={playerRef}
            {...props}
        />
    );
});

VideoPlayer.displayName = 'VideoPlayer';

export default VideoPlayer;
