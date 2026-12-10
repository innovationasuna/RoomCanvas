import fcntl
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
SPEC = importlib.util.spec_from_file_location('layout_runner', Path(__file__).resolve().parents[1]/'scripts/run.py')
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)
SPEC_MV = importlib.util.spec_from_file_location('local_reconstruction', Path(__file__).resolve().parents[1]/'scripts/run_reconstruction.py')
reconstruction = importlib.util.module_from_spec(SPEC_MV)
SPEC_MV.loader.exec_module(reconstruction)


class RunnerTests(unittest.TestCase):
    def test_backend_timing_is_persistable(self):
        result = {'timing': {'started_at': 'start'}}
        runner.finish_timing(result, time.monotonic() - 1)
        self.assertGreaterEqual(result['timing']['elapsed_seconds'], 1)
        self.assertIn('finished_at', result['timing'])

    def test_manifest_order_and_mask_contract(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root/'data/inputs/toy'
            for folder in ('images', 'masks'):
                (directory/folder).mkdir(parents=True)
            for name in ('10', '2', '1'):
                Image.new('RGB', (2, 2)).save(directory/'images'/f'{name}.png')
                Image.new('RGBA', (2, 2), (255, 255, 255, 255)).save(directory/'masks'/f'{name}.png')
            result = runner.input_manifest(root, 'toy')
            self.assertEqual([row['name'] for row in result['images']], ['1', '2', '10'])
            Image.new('L', (2, 2), 255).save(directory/'masks/1.png')
            with self.assertRaisesRegex(ValueError, 'RGBA'):
                runner.input_manifest(root, 'toy')
            (directory/'masks/1.png').unlink()
            with self.assertRaisesRegex(ValueError, 'exactly one matching mask'):
                runner.input_manifest(root, 'toy')
            Image.new('RGBA', (2, 2), (255, 255, 255, 255)).save(directory/'masks/1_mask.png')
            self.assertTrue(runner.input_manifest(root, 'toy')['images'][0]['mask'].endswith('1_mask.png'))
            Image.new('RGBA', (2, 2), (255, 255, 255, 255)).save(directory/'masks/1.png')
            with self.assertRaisesRegex(ValueError, 'exactly one matching mask'):
                runner.input_manifest(root, 'toy')

    def test_selected_views(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root / "data/inputs/toy"
            for folder in ("images", "masks"):
                (directory / folder).mkdir(parents=True)
            for name in ("1", "2", "10"):
                Image.new("RGB", (2, 2)).save(directory / "images" / f"{name}.png")
                Image.new("RGBA", (2, 2), (255, 255, 255, 255)).save(directory / "masks" / f"{name}_mask.png")
            inputs = runner.input_manifest(root, "toy", ["10", "1"])
            self.assertEqual([row["name"] for row in inputs["images"]], ["1", "10"])
            for selected in ([], ["1", "1"], ["missing"]):
                with self.assertRaises(ValueError):
                    runner.input_manifest(root, "toy", selected)

    def test_no_path_escape(self):
        for value in ('../old', '/absolute', '.', '..', 'x/y'):
            with self.assertRaises(ValueError):
                runner.component(value)
        self.assertEqual(runner.component('玩偶-a02'), '玩偶-a02')

    def test_single_view_allowed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root/'data/inputs/toy'
            (directory/'images').mkdir(parents=True)
            (directory/'masks').mkdir()
            Image.new('RGB', (2, 2)).save(directory/'images/1.png')
            Image.new('RGBA', (2, 2), (255, 255, 255, 255)).save(directory/'masks/1_mask.png')
            self.assertEqual(len(runner.input_manifest(root, 'toy')['images']), 1)

    def test_reconstruction_success_and_failure(self):
        for exit_code in (0, 1):
            with self.subTest(exit_code=exit_code), tempfile.TemporaryDirectory() as temporary:
                run = Path(temporary)
                (run/'logs').mkdir()
                (run/'reconstruction').mkdir()
                for name in ('result.glb', 'result.ply'):
                    (run/'reconstruction'/name).write_bytes(b'test fixture')
                command = ['fake-reconstruction']
                outcomes = [subprocess.CompletedProcess(command, exit_code)]
                result = {}
                with patch.object(runner.subprocess, 'run', side_effect=outcomes) as mocked, \
                     patch.object(runner, 'publish_asset') as publish:
                    if exit_code:
                        with self.assertRaises(RuntimeError):
                            runner.execute(run, [('reconstruction', command)], result)
                    else:
                        runner.execute(run, [('reconstruction', command)], result)
                    self.assertEqual(mocked.call_count, 1)
                    self.assertEqual(publish.call_count, 0 if exit_code else 1)
                saved = json.loads((run/'result.json').read_text())
                self.assertEqual(saved['status'], 'failed' if exit_code else 'complete')
                self.assertEqual(saved['asset_ready'], exit_code == 0)
                self.assertFalse(saved['recommendation_ready'])
    def test_options_pass_through_without_benchmark_restrictions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            run = root/'run'
            run.mkdir()
            options = dict(stage1_weighting=False, stage2_weighting=False, stage2_weight_source='visibility')
            (run/'config.yaml').write_text(yaml.safe_dump(dict(seed=42, mv=options)))
            (run/'inputs.json').write_text(json.dumps(dict(input_dir=str(root), mask_prompt='masks', images=[dict(name='1')])))
            upstream = SimpleNamespace(run_weighted_inference=lambda **kwargs: None)
            with patch.dict(sys.modules, run_inference_weighted=upstream), \
                 patch.object(sys, 'argv', ['run_reconstruction.py', '--root', str(root), '--run-dir', str(run)]), \
                 patch.object(reconstruction, 'prepare_pipeline'), \
                 patch.object(reconstruction.os, 'chdir'), \
                 patch.object(upstream, 'run_weighted_inference') as call:
                reconstruction.main()
                for key, value in options.items():
                    self.assertEqual(call.call_args.kwargs[key], value)

    def test_cover_uses_the_same_physical_lease_standalone_and_from_its_parent(self):
        import run_cover
        from roomcanvas_gpu import object_lease

        uuid = 'GPU-00000000-0000-0000-0000-000000000001'
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, CUDA_VISIBLE_DEVICES=uuid,
                ROOMCANVAS_GPU_LOCK_DIR=temp, VIEWFORGE_ROOT=temp, VIEWFORGE_GPU_LOCK=''):
            def score(*args):
                with self.assertRaises(BlockingIOError), object_lease(Path(temp)):
                    self.fail('COVER released the selected GPU while scoring')

            command = ['run_cover.py', '--run-dir', temp]
            with patch.object(run_cover, 'run_cover', side_effect=score) as observed, \
                 patch('run.check_gpu', return_value=uuid):
                with patch.object(sys, 'argv', command):
                    run_cover.main()
                with object_lease(Path(temp)) as parent:
                    with patch.object(sys, 'argv', command + ['--lock-fd', str(parent.fd)]):
                        run_cover.main()
                self.assertEqual(observed.call_count, 2)

    def test_gpu_memory_is_checked_once_the_lock_is_ours(self):
        """While another job holds the lock it also holds the memory; --wait-gpu waits for it."""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for path in ('weights/da3-nested-giant-large/config.json', 'weights/da3-nested-giant-large/model.safetensors',
                         'weights/sam3d/pipeline.yaml',
                         'third_party/dinov2/hubconf.py'):
                (root/path).parent.mkdir(parents=True, exist_ok=True)
                (root/path).touch()
            lock_path = root/'gpu.lock'
            holder = lock_path.open('a')
            fcntl.flock(holder, fcntl.LOCK_EX)
            checked, errors = [], []
            def check_gpu(_, uuid):
                checked.append(holder.closed)
                return 'GPU-test'
            def main():
                try:
                    runner.main()
                except RuntimeError as exc:
                    errors.append(str(exc))
            argv = ['run.py', '--object', 'chair', '--attempt', 'a01', '--wait-gpu']
            env = dict(VIEWFORGE_ROOT=str(root), VIEWFORGE_GPU_LOCK=str(lock_path),
                       CUDA_VISIBLE_DEVICES="GPU-00000000-0000-0000-0000-000000000001", ROOMCANVAS_GPU_LOCK_DIR=str(root/"locks"))
            with patch.dict(runner.os.environ, env), patch.object(sys, 'argv', argv), \
                 patch.object(runner, 'input_manifest', return_value=dict(images=[{}])), \
                 patch.object(runner, 'check_gpu', side_effect=check_gpu), \
                 patch.object(runner, 'stage_inputs', side_effect=RuntimeError('stop here')):
                thread = threading.Thread(target=main)
                thread.start()
                time.sleep(.2)
                self.assertEqual(checked, [])
                holder.close()
                thread.join(5)
            self.assertEqual((checked, errors), ([True], ['stop here']))


if __name__ == '__main__':
    unittest.main()
