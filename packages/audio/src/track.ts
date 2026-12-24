/**
 * Which of a file's sound tracks every tool reads and `render` plays, as an
 * ffmpeg stream (`0:${TRACK}`): the first. With none named, ffmpeg takes the
 * default-flagged track with the most channels, so the words could come from
 * one track and the sound from another (#880).
 */
export const TRACK = "a:0";
