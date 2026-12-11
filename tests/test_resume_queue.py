import asyncio
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from telethon.errors import FloodWaitError

import main
import publisher
import retries
from retries import RetryStore, retry_groups


class ResumeQueueTest(unittest.TestCase):
    def test_retains_unselected_old_and_unreached_groups(self):
        saved = retry_groups([(1, "One"), (2, "Two"), (3, "Three"), (4, "Four")],
                             {1: "sent", 2: "uncertain"})
        self.assertEqual(saved, [[2, "Two", "uncertain"], [3, "Three", "pending"], [4, "Four", "pending"]])
        self.assertEqual(retry_groups([(3, "Three"), (4, "Four")], {3: "sent"}, saved),
                         [[2, "Two", "uncertain"], [4, "Four", "pending"]])

    def test_resume_after_connection_failure_and_flood_wait(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with patch.object(publisher, "DATA", root), patch.object(retries, "ROOT", root / "retries"):
                asyncio.run(self.check_publication())

    async def check_publication(self):
        groups = [(i, f"Group {i}") for i in range(1, 5)]
        sent = []
        intervals = []
        pub = publisher.Publisher(log=lambda message: None)
        pub.account_id = 77
        pub.client = SimpleNamespace(is_connected=lambda: True)
        pub.groups = {key: (name, key) for key, name in groups}
        app = SimpleNamespace(publisher=pub, stop=threading.Event())

        async def allow(*_):
            return True

        async def pause(interval, _stop):
            intervals.append(interval)

        async def send(group, *_):
            sent.append(group)
            if group == 2:
                raise ConnectionError

        pub.check_permissions, pub.wait_interval, pub.send = allow, pause, send
        publish = main.App.publish_with_retry
        result = await publish(app, 77, groups, "Test message", (), 12, False, None, ())
        self.assertEqual(result, (1, 0, 1, False))
        self.assertEqual(sent, [1, 2])
        store = RetryStore(77)
        batch = store.load()
        self.assertEqual([row[2] for row in batch["groups"]], ["uncertain", "pending", "pending"])

        async def send_after_reconnect(group, *_):
            sent.append(group)

        pub.send = send_after_reconnect
        await publish(app, 77, groups[2:], batch["body"], store.files(batch), batch["interval"], False, batch, ())
        self.assertEqual(sent, [1, 2, 3, 4])
        self.assertEqual(intervals, [12, 12])
        batch = store.load()
        self.assertEqual(batch["groups"], [[2, "Group 2", "uncertain"]])
        await publish(app, 77, [groups[1]], batch["body"], store.files(batch), 12, False, batch, ())
        self.assertEqual(sent, [1, 2, 3, 4])

        async def limited(*_):
            raise FloodWaitError(request=None, capture=60)

        pub.send = limited
        await publish(app, 77, groups, "Other message", (), 12, False, None, ())
        batch = store.load()
        self.assertEqual([row[2] for row in batch["groups"]], ["pending"] * 4)
        self.assertGreater(batch["resume_after"], main.datetime.now().timestamp())


if __name__ == "__main__":
    unittest.main()
