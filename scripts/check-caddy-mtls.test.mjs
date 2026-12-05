import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import {
  activeCaddyfiles,
  auditCaddyfiles,
  public2053HostsWithoutClientAuth,
} from "./check-caddy-mtls.mjs";

test("a :2053 block without client_auth is reported", () => {
  const text = `https://103.125.219.59.sslip.io:2053 {
	reverse_proxy 127.0.0.1:8080
}

https://jamesbar.top:2053 {
	tls {
		client_auth {
			mode require_and_verify
		}
	}
}
`;
  assert.deepEqual(public2053HostsWithoutClientAuth(text), ["103.125.219.59.sslip.io"]);
});

test("nested braces inside a mTLS block are not false positives", () => {
  const text = `https://jamesbar.top:2053 {
	tls {
		client_auth {
			mode require_and_verify
		}
	}
	handle @x {
		reverse_proxy 127.0.0.1:8091
	}
}
`;
  assert.deepEqual(public2053HostsWithoutClientAuth(text), []);
});

test("a comment mentioning client_auth does not satisfy the check", () => {
  const text = `https://open.example:2053 {
	# client_auth
	reverse_proxy 127.0.0.1:8080
}
`;
  assert.deepEqual(public2053HostsWithoutClientAuth(text), ["open.example"]);
});

test("client_auth mode request is not require_and_verify", () => {
  const text = `https://jamesbar.top:2053 {
	tls {
		client_auth {
			mode request
		}
	}
}
`;
  assert.deepEqual(public2053HostsWithoutClientAuth(text), ["jamesbar.top"]);
});

test("a :2053 site with the opening brace on the next line is still checked", () => {
  const text = `https://jamesbar.top:2053
{
	tls {
		client_auth {
			mode require_and_verify
		}
	}
}
`;
  assert.deepEqual(public2053HostsWithoutClientAuth(text), []);
});

test("active Caddyfiles in this repo require client_auth on :2053", () => {
  const files = activeCaddyfiles();
  assert.ok(files.length >= 3);
  for (const file of files) {
    assert.ok(existsSync(file), `missing ${file}`);
  }
  const violations = auditCaddyfiles(files);
  assert.deepEqual(violations, [], JSON.stringify(violations, null, 2));
});
