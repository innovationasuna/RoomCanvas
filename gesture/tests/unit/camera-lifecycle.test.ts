import {afterEach, expect, it, vi} from 'vitest';
import {CameraSource} from '../../src/camera/camera';

afterEach(() => vi.unstubAllGlobals());

it('a superseded playback failure and old device disconnect cannot stop the new camera', async () => {
  const tracks = [0, 1].map(() => ({stop:vi.fn(), addEventListener:vi.fn()}));
  const streams = tracks.map(track => ({getTracks:() => [track], getVideoTracks:() => [track]}));
  const getUserMedia = vi.fn().mockResolvedValueOnce(streams[0]).mockResolvedValueOnce(streams[1]);
  vi.stubGlobal('navigator', {mediaDevices:{getUserMedia}});
  let rejectFirst!: (error:Error) => void;
  const play = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => {rejectFirst = reject;})).mockResolvedValue(undefined);
  const video = {play, srcObject:null} as unknown as HTMLVideoElement;
  const camera = new CameraSource(video);
  camera.onDisconnect = vi.fn();
  const first = camera.start();
  await Promise.resolve();
  expect(await camera.start()).toBe(true);
  rejectFirst(new Error('old playback interrupted'));
  expect(await first).toBe(false);
  tracks[0].addEventListener.mock.calls[0][1]();
  expect(camera.onDisconnect).not.toHaveBeenCalled();
  expect(tracks[1].stop).not.toHaveBeenCalled();
  expect(video.srcObject).toBe(streams[1]);
  tracks[1].addEventListener.mock.calls[0][1]();
  expect(camera.onDisconnect).toHaveBeenCalledOnce();
  camera.stop();
});
