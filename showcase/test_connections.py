from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from connections import Connections


class ConnectionHistoryTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'state' / 'profiles.sqlite3'
        self.link = Mock()
        self.url = 'http://127.0.0.1:7880/web/'
        self.link.connect.return_value = self.link.status.return_value = self.url
        self.c = Connections(self.path, self.link)
        self.profile = dict(name='工作室', mode='local', port=7880)

    def test_restart_requires_new_check_and_failed_switch_preserves_active(self):
        state = self.c.action('connect', self.profile)
        self.assertEqual((state['recent'], state['active'], state['url']), ('工作室','工作室',self.url))
        self.link.connect.side_effect = ValueError('服务不可用')
        with self.assertRaisesRegex(ValueError, '服务不可用'):
            self.c.action('connect', dict(self.profile, name='另一台'))
        self.assertEqual(self.c.status(), state)
        fresh = Connections(self.path, Mock()).status()
        self.assertIsNone(fresh['active'])
        self.assertIsNone(fresh['url'])
        self.assertEqual(fresh['recent'], state['recent'])
        self.assertEqual(fresh['profiles'], state['profiles'])

    def test_edit_rename_conflict_disconnect_delete(self):
        self.c.action('connect', self.profile)
        renamed = dict(self.profile, name='实验室')
        self.assertEqual(self.c.action('save', dict(profile=renamed, previous='工作室'))['active'], '实验室')
        self.c.action('save', dict(profile=self.profile))
        with self.assertRaises(ValueError):
            self.c.action('save', dict(profile=self.profile, previous='实验室'))
        self.assertEqual(len(self.c.status()['profiles']), 2)
        modified = self.c.action('save', dict(profile=dict(renamed, port=7999), previous='实验室'))
        self.assertIsNone(modified['active'])
        self.assertIsNone(modified['recent'])
        self.link.disconnect.assert_called_once()
        self.c.action('connect', renamed)
        self.assertIsNone(self.c.action('disconnect', {})['url'])
        self.c.action('connect', renamed)
        state = self.c.action('delete', {'name':'实验室'})
        self.assertIsNone(state['url'])
        self.assertEqual([p['name'] for p in state['profiles']], ['工作室'])

    def test_inspect_does_not_save_and_secrets_are_rejected(self):
        with patch('connections.inspect_deployment', return_value=[dict(title='服务',status='ready')]) as inspect:
            state = self.c.action('inspect', self.profile)
        self.assertEqual(state['steps'][0]['status'], 'ready')
        self.assertEqual(state['profiles'], [])
        inspect.assert_called_once()
        for param in ('password', 'token', 'key', 'api_key'):
            with self.assertRaises(ValueError):
                self.c.action('save', {'profile':dict(self.profile, **{param:'secret'})})
        self.assertEqual(self.c.status()['profiles'], [])
