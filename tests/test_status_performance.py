"""Status responde enquanto o Discord demora, com uma unica consulta em voo."""
import threading
import unittest
from unittest.mock import patch

import admin
from tests import test_site


class StatusPerformanceTests(unittest.TestCase):
    def setUp(self):
        test_site.SiteTests.setUp(self)
        for mock in (
            patch.object(admin, "_status_cache", {"dados": None, "ts": 0.0}),
            patch.object(admin, "_status_trava", threading.Lock()),
            patch.object(admin, "_status_atualizando", False),
            patch.object(admin, "_bot_esta_rodando", return_value=True),
            patch.object(admin, "_contar_servidores", new=lambda token: "pedido-discord"),
            patch.dict(admin.os.environ, {"DISCORD_BOT_TOKEN": "fixture-token"}),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def test_cold_status_does_not_wait_and_coalesces_visitors(self):
        entered, release, done = (threading.Event() for _ in range(3))
        original = admin._atualizar_status_discord

        def remote(*args, **kwargs):
            entered.set()
            if not release.wait(5):
                raise TimeoutError("fixture release")
            return 112

        def update(token):
            try:
                original(token)
            finally:
                done.set()

        with patch.object(admin, "rodar", side_effect=remote) as call, \
                patch.object(admin, "_atualizar_status_discord", side_effect=update):
            try:
                for _ in range(12):
                    response = self.client.get("/api/status")
                    self.assertEqual(response.status_code, 200)
                    self.assertIsNone(response.json["servidores"])
                    self.assertTrue(response.json["online"])
                self.assertTrue(entered.wait(1))
                self.assertEqual(call.call_count, 1)
                self.assertFalse(done.is_set())
            finally:
                release.set()
                self.assertTrue(done.wait(3))
            self.assertEqual(self.client.get("/api/status").json["servidores"], 112)

    def test_failure_preserves_stale_count_and_backs_off(self):
        admin._status_cache.update(dados={"servidores": 112}, ts=1.0)
        admin._status_atualizando = True
        with patch.object(admin, "rodar", side_effect=TimeoutError), \
                patch.object(admin.time, "time", return_value=1000.0):
            admin._atualizar_status_discord("fixture-token")
            with patch.object(admin.threading, "Thread") as start:
                self.assertEqual(self.client.get("/api/status").json["servidores"], 112)
                start.assert_not_called()
        self.assertFalse(admin._status_atualizando)

    def test_cached_count_keeps_online_and_catalog_count_current(self):
        admin._status_cache.update(dados={"servidores": 112, "personagens": -1}, ts=1000.0)
        with patch.object(admin.time, "time", return_value=1010.0), \
                patch.object(admin, "_bot_esta_rodando", return_value=False), \
                patch.object(admin.threading, "Thread") as start:
            response = self.client.get("/api/status")
            self.assertFalse(response.json["online"])
            self.assertEqual(response.json["personagens"], len(admin.indice.herois))
            self.assertEqual(response.json["servidores"], 112)
            start.assert_not_called()

    def test_worker_start_failure_does_not_leave_refresh_locked(self):
        with patch.object(admin.threading, "Thread") as worker:
            worker.return_value.start.side_effect = RuntimeError("fixture")
            self.assertEqual(self.client.get("/api/status").status_code, 200)
            self.assertFalse(admin._status_atualizando)
            self.assertGreater(admin._status_cache["ts"], 0)
