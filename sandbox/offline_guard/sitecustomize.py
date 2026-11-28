import os, socket

if os.environ.get("MINE_SANDBOX_OFFLINE") == "1":
    _orig_connect = socket.socket.connect
    _orig_connect_ex = socket.socket.connect_ex

    def _is_loopback(addr):
        if isinstance(addr, tuple) and len(addr) >= 1:
            host = str(addr[0]).lower()
            return host in ("127.0.0.1", "localhost", "::1", "")
        return False

    def _guarded_connect(self, address):
        if not _is_loopback(address):
            raise PermissionError(
                f"mine-agent Sandbox Offline Lock blocked outbound connection to {address}"
            )
        return _orig_connect(self, address)

    def _guarded_connect_ex(self, address):
        if not _is_loopback(address):
            raise PermissionError(
                f"mine-agent Sandbox Offline Lock blocked outbound connection to {address}"
            )
        return _orig_connect_ex(self, address)

    socket.socket.connect = _guarded_connect
    socket.socket.connect_ex = _guarded_connect_ex
