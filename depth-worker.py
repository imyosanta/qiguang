"""Infer continuous inverse depth and recover hidden color behind depth cuts."""
from io import BytesIO
import json
import os
from pathlib import Path
import struct
import sys
import time

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image

MODEL = Path(os.environ.get("DEPTH_MODEL_PATH") or (Path(__file__).resolve().parent / ".models/depth-anything-v2-small/model.onnx"))
WIDTH, HEIGHT = 864, 1152
GRID_W, GRID_H = 433, 577
BAND = 52
cv2.setNumThreads(3)
settings = ort.SessionOptions()
settings.intra_op_num_threads = 6
settings.inter_op_num_threads = 1
session = ort.InferenceSession(str(MODEL), sess_options=settings, providers=["CPUExecutionProvider"])

def guided(depth, guide, radius=5, eps=.003):
    k = (2*radius+1,)*2
    mean = lambda x: cv2.boxFilter(x, -1, k)
    a = (mean(depth*guide)-mean(depth)*mean(guide)) / (mean(guide*guide)-mean(guide)**2+eps)
    return mean(a)*guide + mean(mean(depth)-a*mean(guide))

def distance_and_nearest(mask):
    d, labels = cv2.distanceTransformWithLabels(mask.astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    ys, xs = np.where(~mask)
    yy = np.zeros(int(labels.max())+1, np.intp)
    xx = np.zeros_like(yy)
    yy[labels[ys,xs]] = ys
    xx[labels[ys,xs]] = xs
    return d, yy[labels], xx[labels]

def infer(data):
    start = time.perf_counter()
    source = Image.open(BytesIO(data)).convert("RGB")
    tensor = np.asarray(source.resize((518, 686), Image.Resampling.BICUBIC), dtype=np.float32) / 255
    rgb = np.asarray(source.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS))
    tensor = (tensor - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)
    tensor = np.ascontiguousarray(tensor.transpose(2, 0, 1)[None])
    loaded = time.perf_counter()
    raw = session.run(None, {session.get_inputs()[0].name: tensor})[0]
    inferred = time.perf_counter()
    return raw[0], rgb, {"input": list(tensor.shape), "output": list(raw.shape),
                        "provider": session.get_providers(), "loadAndPrepareSeconds": loaded-start,
                        "inferenceSeconds": inferred-loaded}

def clean_depth(raw, rgb):
    fit = cv2.resize(raw, (WIDTH, HEIGHT), interpolation=cv2.INTER_CUBIC)
    lo, hi = np.percentile(fit, [2, 98])
    fit = ((fit-lo) / max(hi-lo, 1e-6)).clip(0, 1)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    depth = guided(fit, gray, radius=4, eps=.003).clip(0, 1)
    # The normalized inverse depth is continuous. Steepen steep boundaries
    # where a small image edge agrees with the depth model.
    local_smooth = cv2.GaussianBlur(depth, (0, 0), 3)
    depth = (depth + .63*(depth-local_smooth)).clip(0, 1)
    # Preserve thin structures generically where coherent image edges and a
    # continuous neighborhood agree. A cross-bilateral guide avoids polygons
    # tied to a known subject or crop.
    depth = cv2.medianBlur(depth.astype(np.float32), 5)
    # Bridge narrow gaps within fine foreground structures before mesh cuts.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21))
    return cv2.dilate(cv2.morphologyEx(depth, cv2.MORPH_CLOSE, kernel), np.ones((5,5), np.uint8))


def repair(rgb, depth, cut_delta):
    """Recover near-side hidden surfaces for the budgeted camera travel."""
    radius = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*BAND+1, 2*BAND+1))
    # A mask only where a plausible background sample is nearby keeps the
    # two continuous surfaces coincident outside depth discontinuities.
    near_min = cv2.erode(depth, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13,13)))
    near_max = cv2.dilate(depth, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13,13)))
    edge = (near_max-near_min > cut_delta) & (depth > near_min+.018)
    seeds = edge & (depth > (near_min+near_max)*.5)
    far_seeds = (near_max-near_min > cut_delta) & (depth < (near_min+near_max)*.48)
    if not far_seeds.any():
        return rgb, depth, seeds
    _, far_y, far_x = distance_and_nearest(~far_seeds)
    near_zone = cv2.dilate(seeds.astype(np.uint8), radius).astype(bool)
    donor = depth[far_y, far_x]
    mask = near_zone & (depth > cv2.erode(depth, radius)+.12)
    mask = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3,3),np.uint8)).astype(bool)
    if not mask.any():
        return rgb, depth, mask
    # Six guard pixels prevent foreground-colored edge taps entering Telea.
    # The silhouette interiors and the exposed edge band are separate:
    # near-side silhouette pixels never seed the repaired band.
    outer = cv2.dilate(mask.astype(np.uint8), np.ones((13,13),np.uint8)).astype(bool)
    dist, yy, xx = distance_and_nearest(outer)
    far_rgb = rgb.copy()
    small_shape = (WIDTH//7, HEIGHT//7)
    small_rgb = cv2.resize(rgb,small_shape,interpolation=cv2.INTER_AREA)
    small_mask = cv2.resize(outer.astype(np.float32),small_shape,interpolation=cv2.INTER_AREA)
    small_mask = cv2.dilate((small_mask>.015).astype(np.uint8),np.ones((3,3),np.uint8))
    interior = cv2.inpaint(small_rgb,small_mask,4.0,cv2.INPAINT_TELEA)
    interior = cv2.resize(interior,(WIDTH,HEIGHT),interpolation=cv2.INTER_CUBIC)
    far_rgb[outer] = interior[outer]
    # Donor seeds on the far side avoid seeding the wide strip from the
    # foreground side. Perpendicular inpainting restores smooth tonal edges.
    stripe = outer & (dist <= BAND)
    fill = cv2.inpaint(far_rgb, stripe.astype(np.uint8), 4.0, cv2.INPAINT_TELEA)
    rear = np.where(outer, np.minimum(depth, donor), depth)
    rear = np.minimum(depth, cv2.GaussianBlur(rear, (0,0), 1.5))
    return fill, limit_rear_gradient(rear), outer

def limit_rear_gradient(depth, per_pixel=.0084):
    # The rear mesh must remain continuous and at or behind the front.
    # This separable distance envelope limits every diagonal grid edge
    # to about .034 normalized inverse-depth units.
    result = depth.astype(np.float32)
    for axis in (1,0):
        distance = np.arange(result.shape[axis],dtype=np.float32)*per_pixel
        if axis == 0:
            distance = distance[:,None]
        forward = np.minimum.accumulate(result-distance,axis=axis)+distance
        reversed_data = np.flip(result+distance,axis=axis)
        backward = np.flip(np.minimum.accumulate(reversed_data,axis=axis),axis=axis)-distance
        result = np.minimum(forward,backward)
    return result

def encode_jpeg(rgb):
    output = BytesIO()
    Image.fromarray(rgb).save(output, format="JPEG", quality=94, subsampling=0)
    return output.getvalue()


def build(data):
    raw, rgb, metrics = infer(data)
    start = time.perf_counter()
    depth = clean_depth(raw, rgb)
    back, rear, mask = repair(rgb, depth, .079)
    pack = lambda array: cv2.resize(array, (GRID_W, GRID_H), interpolation=cv2.INTER_LINEAR).astype("<f4").tobytes()
    source, background = encode_jpeg(rgb), encode_jpeg(back)
    metrics.update(grid=[GRID_W, GRID_H], teleaBand=BAND, repairPixels=int(mask.sum()),
                   recoverySeconds=time.perf_counter()-start)
    info = json.dumps(metrics).encode()
    return struct.pack(">III", len(info), len(source), len(background)) + info + source + background + pack(depth) + pack(rear)


inp = sys.stdin.buffer
out = sys.stdout.buffer
while size := inp.read(4):
    try:
        response = build(inp.read(struct.unpack(">I", size)[0]))
    except Exception:
        response = b""
    out.write(struct.pack(">I", len(response)))
    out.write(response)
    out.flush()
