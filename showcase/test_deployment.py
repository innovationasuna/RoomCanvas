"""Check that the deployment guide diagnoses the selected server without changing it."""
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

from deployment import _facts, _PROBE, inspect_deployment


SSH = dict(mode="ssh", host="gpu", project="/data/a project", port=7880, name="Demo")
ALL = set("platform gpu git bash python uv conda repo exists config image_key room_env obj_env room_models obj_models obj_root gateway done".split())


class DeploymentTests(unittest.TestCase):
    @patch("deployment.subprocess.run")
    def test_remote_command_and_error_do_not_expose_diagnostics(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, b"server banner\nrc:git\nrc:done\n", b"")
        self.assertEqual(_facts("gpu", SSH["project"]), {"git", "done"})
        argv = run.call_args.args[0]
        self.assertIn("BatchMode=yes", argv)
        self.assertEqual(shlex.split(argv[-1]), ["sh", "-s", "--", SSH["project"], "7870", "check"])
        self.assertEqual(run.call_args.kwargs["input"], _PROBE.encode())
        run.return_value = subprocess.CompletedProcess([], 255, b"", b"Permission denied private-local-keypath")
        with self.assertRaisesRegex(ValueError, "SSH 身份验证") as ctx:
            _facts("gpu", "/srv")
        self.assertNotIn("private-local-keypath", str(ctx.exception))
        run.return_value = subprocess.CompletedProcess([], 0, b"unexpected", b"")
        with self.assertRaisesRegex(ValueError, "未完成"):
            _facts("gpu", "/srv")

    @patch("deployment._facts")
    def test_fresh_and_occupied_checkout(self, facts):
        facts.return_value = {"git", "done"}
        final = inspect_deployment(SSH)[-1]
        self.assertEqual(final["status"], "action")
        self.assertEqual(shlex.split(final["command"])[-1], SSH["project"])
        facts.return_value.add("exists")
        self.assertNotIn("command", inspect_deployment(SSH)[-1])

    @patch("deployment.RealLink")
    @patch("deployment._facts")
    def test_pass_checks_and_release_probe_tunnel(self, facts, link):
        facts.return_value = ALL
        self.assertTrue(all(s["status"] == "ready" for s in inspect_deployment(SSH)))
        link.return_value.connect.assert_called_once_with(SSH)
        link.return_value.disconnect.assert_called_once()

    @patch("deployment.RealLink")
    @patch("deployment._facts")
    def test_incomplete_objects_and_down_frontend(self, facts, link):
        facts.return_value = ALL - {"obj_models", "obj_env", "gateway"}
        link.return_value.connect.side_effect = ValueError("端口未响应。")
        rows = {s["title"]: s for s in inspect_deployment(SSH)}
        for name in ("模型资源", "重建依赖"):
            self.assertIn("setup_server.sh objects --dry-run", rows[name]["command"])
        self.assertIn("start_server.sh", rows["服务网关"]["command"])
        self.assertIn("SSH 网关", rows["真实服务连接"]["detail"])
        self.assertIn("端口未响应", rows["真实服务连接"]["detail"])
        link.return_value.disconnect.assert_called_once()

    @patch("deployment.verify_port")
    def test_local_rechecks_and_explains_how_to_start(self, verify):
        profile = dict(SSH, mode="local", host="", project="")
        self.assertEqual(inspect_deployment(profile)[0]["status"], "ready")
        verify.side_effect = ValueError("无法连接。")
        row, = inspect_deployment(profile)
        self.assertIn("serve.py --ssh gpu-host", row["command"])
        self.assertEqual(row["status"], "action")
        self.assertEqual(verify.call_count, 2)

    @unittest.skipUnless(shutil.which("sh") and shutil.which("python3"), "Linux server probe")
    def test_probe_ignores_shell_code_and_does_not_print_private_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel in (".env", "scripts/setup_server.sh", "scripts/start_server.sh", "web/scripts/serve.py"):
                dest = root / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text("do-not-return-secrets")
            (root/".env").write_text("OPENAI_API_KEY=do-not-return-secrets\n")
            config = root / "object-reconstruction/configs/local.env"
            config.parent.mkdir(parents=True)
            marker = root / "unexpected-file"
            config.write_text('export VIEWFORGE_ROOT="$(touch ' + shlex.quote(str(marker)) + ')"')
            proc = subprocess.run(["sh", "-s", "--", str(root), "7870", "check"], input=_PROBE, text=True, capture_output=True, check=True)
            self.assertIn("rc:repo", proc.stdout.splitlines())
            self.assertIn("rc:config", proc.stdout.splitlines())
            self.assertIn("rc:image_key", proc.stdout.splitlines())
            self.assertIn("rc:done", proc.stdout.splitlines())
            self.assertNotIn("rc:obj_root", proc.stdout.splitlines())
            self.assertNotIn("do-not-return-secrets", proc.stdout + proc.stderr)
            self.assertFalse(marker.exists())

    @patch("deployment.RealLink")
    @patch("deployment._facts")
    def test_gateway_reports_health_and_errors_without_starting_frontend(self, facts, link):
        profile = dict(SSH, mode="gateway", port=17870)
        facts.return_value = ALL | {"gateway_verified"}
        self.assertEqual(inspect_deployment(profile)[-1]["status"], "ready")
        facts.assert_called_once_with("gpu", SSH["project"], 17870, True)
        for flag, message in (("token_rejected", "拒绝"), ("gateway_preview", "预览"), ("token_unavailable", "凭证")):
            facts.return_value = ALL | {flag}
            row = inspect_deployment(profile)[-1]
            self.assertEqual(row["status"], "action")
            self.assertIn(message, row["detail"])
        link.assert_not_called()

    @unittest.skipUnless(shutil.which("sh") and shutil.which("python3"), "Linux server probe")
    def test_selected_gateway_receives_authenticated_read_only_checks(self):
        credential = os.urandom(32).hex()
        paths = []
        class Gateway(BaseHTTPRequestHandler):
            def do_GET(self):
                paths.append(self.path)
                if self.headers.get("Authorization") != "Bearer " + credential:
                    self.send_response(401)
                    self.send_header("WWW-Authenticate", "Bearer")
                    self.end_headers()
                else:
                    data = {"ok": True, "preview": False} if self.path == "/room-reconstruction/health" else {"service": "roomcanvas-objects", "status": "ok"}
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps(data).encode())
            def log_message(self, *args):
                pass
        with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Gateway) as server:
            root = Path(tmp)
            (root/"scripts").mkdir()
            shutil.copy(Path(__file__).resolve().parents[1]/"scripts/service_auth.py", root/"scripts")
            token = root/"service.token"
            token.write_text(credential)
            token.chmod(0o600)
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                proc = subprocess.run(["sh", "-s", "--", str(root), str(server.server_port), "verify"],
                                      input=_PROBE, text=True, capture_output=True, check=True,
                                      env=dict(os.environ, ROOMCANVAS_TOKEN_FILE=str(token)))
            finally:
                server.shutdown()
                worker.join()
            self.assertEqual(paths, ["/room-reconstruction/health", "/room-reconstruction/health", "/health"])
            self.assertIn("rc:gateway_verified", proc.stdout.splitlines())
            self.assertNotIn(credential, proc.stdout + proc.stderr)
