// A tiny Grouper web services server for a test portal, with no Grouper and no network.
//
//   node tests/grouper/grouper-ws.mjs
//
// It answers the Grouper web services REST calls uPortal's GrouperEntityGroupStore makes, from an
// in-memory picture of one group, "test:lab" (display name "test:Test Grouper Lab"), and whose members
// it has. grouper-group.spec.ts changes that picture, or takes the server away, through a control
// port:
//
//   POST :18644/member/<uid>        with {"member": true|false}   adds or removes a member
//   POST :18644/pass                                              answers normally (the start)
//   POST :18644/hang                                              accepts the call and never answers
//   GET  :18644/state                                             the current members, as JSON
//
// The web services port is 18643; grouper.client.properties (set by configure.sh) points the portal
// at it. Stop it with Ctrl-C. No arguments, no Java, no network.

/* global Buffer, console, process, URL */

import http from "node:http";
import { text } from "node:stream/consumers";

const WS_PORT = 18643;
const CONTROL_PORT = 18644;
const HOST = "127.0.0.1";

const GROUP_NAME = "test:lab";
const GROUP_DISPLAY = "test:Test Grouper Lab"; // with the folder, as Grouper has it

const state = { members: new Set(["student"]), hanging: false };

function groupJson() {
  return {
    name: GROUP_NAME,
    displayName: GROUP_DISPLAY,
    displayExtension: "Test Grouper Lab",
    description: "a test lab",
    uuid: "lab-uuid",
    idIndex: "1",
    typeOfGroup: "group",
  };
}

/** The uid named in a request body, if any current or past member appears in it. */
function subjectIn(body) {
  for (const uid of ["student", "faculty", "staff", "admin"]) {
    if (body.includes(`"${uid}"`)) {
      return uid;
    }
  }
  return null;
}

function send(res, obj, success = true) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(200, {
    "Content-Type": "application/json",
    "X-Grouper-success": success ? "T" : "F",
    "X-Grouper-resultCode": success ? "SUCCESS" : "PROBLEM",
  });
  res.end(body);
}

const meta = { success: "T", resultCode: "SUCCESS" };

const LOG = process.env.GROUPER_WS_LOG === "1";

const ws = http.createServer(async (req, res) => {
  const body = await text(req);
  if (LOG) {
    const kind = (body.match(/WsRest\w+Request/) || ["?"])[0];
    console.log(`ws ${kind}${state.hanging ? " (hanging)" : ""}`);
  }
  if (state.hanging) {
    return; // accept the connection and never answer
  }
  if (body.includes("WsRestFindGroupsRequest")) {
    // Grouper finds a group by its name only, not by its display name. A lookup of any other name (a
    // member, when the store asks whether it is itself a group) must find nothing, or the group
    // would look like a member of itself.
    const named = body.includes(GROUP_NAME);
    send(res, {
      WsFindGroupsResults: {
        resultMetadata: meta,
        groupResults: named ? [groupJson()] : [],
      },
    });
  } else if (body.includes("WsRestGetGroupsRequest")) {
    // The subject's groups: the lab group only if the subject is a member.
    const uid = subjectIn(body);
    const groups = uid && state.members.has(uid) ? [groupJson()] : [];
    send(res, {
      WsGetGroupsResults: {
        resultMetadata: meta,
        results: [{ resultMetadata: meta, wsGroups: groups }],
      },
    });
  } else if (body.includes("WsRestHasMemberRequest")) {
    const uid = subjectIn(body);
    const code = uid && state.members.has(uid) ? "IS_MEMBER" : "IS_NOT_MEMBER";
    send(res, {
      WsHasMemberResults: {
        resultMetadata: meta,
        results: [{ resultMetadata: { success: "T", resultCode: code } }],
      },
    });
  } else if (body.includes("WsRestGetMembersRequest")) {
    // g:gsa is Grouper's group source: when the store asks for the group's
    // subgroups it names that source, and the lab group has none. Otherwise
    // the members are people, from an ordinary source.
    const wantsSubgroups = body.includes("g:gsa");
    const subjects = wantsSubgroups
      ? []
      : [...state.members].map((uid) => ({
          id: uid,
          name: uid,
          sourceId: "jdbc",
          resultCode: "SUCCESS",
        }));
    send(res, {
      WsGetMembersResults: {
        resultMetadata: meta,
        results: [
          { resultMetadata: meta, wsGroup: groupJson(), wsSubjects: subjects },
        ],
      },
    });
  } else {
    send(
      res,
      {
        WsRestResultProblem: {
          resultMetadata: { success: "F", resultCode: "PROBLEM" },
        },
      },
      false,
    );
  }
});

const control = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}`);
  if (req.method === "GET" && url.pathname === "/state") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ members: [...state.members], hanging: state.hanging }),
    );
    return;
  }
  if (req.method === "POST") {
    if (url.pathname === "/hang") {
      state.hanging = true;
    } else if (url.pathname === "/pass") {
      state.hanging = false;
    } else if (url.pathname.startsWith("/member/")) {
      const uid = decodeURIComponent(url.pathname.slice("/member/".length));
      const wanted = JSON.parse((await text(req)) || "{}").member === true;
      if (wanted) {
        state.members.add(uid);
      } else {
        state.members.delete(uid);
      }
    } else {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(204).end();
    return;
  }
  res.writeHead(404).end();
});

ws.listen(WS_PORT, HOST, () =>
  console.log(`grouper web services on ${HOST}:${WS_PORT}`),
);
control.listen(CONTROL_PORT, HOST, () =>
  console.log(`grouper control on ${HOST}:${CONTROL_PORT}`),
);
