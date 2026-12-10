"""Convert saved DA3 foreground samples into the viewer's unit-scale display space."""
from pathlib import Path


def foreground_scan(directory):
    """Return a compact colored scan, or None when the export lacks matching inputs."""
    archive = directory / 'depth.npz'
    if not archive.is_file():
        return None
    import numpy as np
    from PIL import Image, ImageOps

    with np.load(archive, allow_pickle=False) as data:
        if not {'image_files', 'extrinsics'} <= set(data.files):
            return None
        if 'coordinate_system' in data and str(data['coordinate_system']) != 'opencv':
            return None
        if 'pointmaps' in data:
            points = data['pointmaps']
        elif 'pointmaps_sam3d' in data:
            points = data['pointmaps_sam3d'].transpose(0, 2, 3, 1)
        else:
            return None
        names = [Path(str(path).replace('\\', '/')).name for path in data['image_files']]
        poses = data['extrinsics']

    if (not names or points.ndim != 4 or points.shape[-1] != 3 or len(points) != len(names)
            or poses.shape not in ((len(names), 3, 4), (len(names), 4, 4))
            or not np.isfinite(poses).all() or len(set(names)) != len(names)):
        return None
    # export_case renumbers photos and masks in lexicographic order; DA3 uses natural order.
    images = sorted((directory / 'images').glob('*.png'))
    masks = sorted((directory / 'masks').glob('*.png'))
    if (len(images) != len(names) or [p.name for p in masks] != [p.name for p in images]
            or any(Path(name).suffix.lower() != '.png' for name in names)):
        return None
    frames = dict(zip(sorted(names), zip(images, masks)))
    rng = np.random.default_rng(407)
    samples, colors = [], []
    limit = 4096
    first = poses[0]
    for name, frame, pose in zip(names, points, poses):
        photo_path, mask_path = frames[name]
        size = (frame.shape[1], frame.shape[0])
        with Image.open(photo_path) as photo, Image.open(mask_path) as mask:
            photo, mask = ImageOps.exif_transpose(photo), ImageOps.exif_transpose(mask)
            if photo.size != mask.size or 'A' not in mask.getbands():
                continue
            # Cropped inputs require the crop parameters, absent from this export.
            if abs(photo.width * size[1] / photo.height - size[0]) > 1:
                continue
            alpha = np.asarray(mask.getchannel('A').resize(size, Image.Resampling.BOX))
            rgb = np.asarray(photo.convert('RGB').resize(size, Image.Resampling.BOX))
        foreground = (alpha >= 250) & np.isfinite(frame).all(axis=2) & (frame[..., 2] > 0)
        pixels = np.flatnonzero(foreground)
        if not len(pixels):
            continue
        pixels = rng.choice(pixels, min(len(pixels), limit), replace=False)
        # Inverse DA3 world-to-camera rigid pose, followed by the first camera's pose.
        world = (frame.reshape(-1, 3)[pixels] - pose[:3, 3]) @ pose[:3, :3]
        samples.append((world @ first[:3, :3].T + first[:3, 3]) * [1, -1, -1])
        colors.append(rgb.reshape(-1, 3)[pixels])
    if not samples:
        return None
    samples, colors = np.concatenate(samples), np.concatenate(colors)
    # Trim sparse depth outliers; use one scale to preserve the measured proportions.
    low, high = np.percentile(samples, [0.5, 99.5], axis=0)
    inside = np.flatnonzero(((samples >= low) & (samples <= high)).all(axis=1))
    if not len(inside) or high[1] - low[1] < 1e-8:
        return None
    chosen = rng.choice(inside, min(len(inside), limit), replace=False)
    origin = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2]
    # The export lacks the canonical mesh pose; this normalization is for playback only.
    normalized = (samples[chosen] - origin) / max(high - low)
    return {'positions': normalized.round(4).tolist(), 'colors': colors[chosen].tolist()}
