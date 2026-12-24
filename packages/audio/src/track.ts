/**
 * Which of a file's sound tracks every tool reads and `render` plays, as an
 * ffmpeg stream (`0:${TRACK}`): the first. With none named, ffmpeg takes the
 * default-flagged track with the most channels, so the words could come from
 * one track and the sound from another (#880).
 */
export const TRACK = "a:0";

/**
 * The filters that put a track's sound at its own times, from 0: silence
 * before sound that starts late, and in a gap of more than 20 ms, where ffmpeg
 * would close it up and move what follows early (#879).
 *
 * aresample's async mode alone also drops sound where timestamps overlap: ones
 * that wobbled by 12 ms lost 500 pieces in five minutes. So asetpts first runs
 * each frame on from where the last one ended, kept in ld(0), unless there's a
 * gap, and aresample only ever fills.
 */
// ponytail: the silence is held in memory while it's added, 70 MB a minute of gap in 48 kHz stereo. Cut the stretch at its gaps if hour-long ones turn up.
export const ON_CLOCK =
  "asetpts='st(0,if(N,if(gt(PTS-ld(0),0.02/TB),PTS,ld(0)),PTS)+S/SR/TB)-S/SR/TB'," +
  "aresample=async=1:min_hard_comp=0.01:first_pts=0";
