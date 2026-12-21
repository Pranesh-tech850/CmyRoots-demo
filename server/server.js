
// server/server.js
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

// Family tree
// Family tree
const {
  registerTreeHandlers,
  registerTreeRoutes,
  syncMembers,
  removeMembers,
  getConnectedNames,
  getChatContacts,
  broadcastTree,
  connectedTo,
  userId,
} = require("./familyTree.js");

const { readState } = require("./familyTreeStore");

// Cookie-based authentication
const {
  registerAuthRoutes,
  requireAuth,
  getCookieToken,
} = require("./auth");

// PostgreSQL
const {
  initDb,
  getHistory,
  saveMessage,
  deleteMessage,
  listMembers,
  findUser,
  getGroup,
  getGroupsFor,
  getGroupMembers,
  createGroup,
  leaveGroup,
  findSession,
  removeDemoAccounts,
} = require("./db");

// Uploads
const {
  UPLOAD_DIR,
  MAX_IMAGE_BYTES,
  saveImage,
  removeImage,
} = require("./uploads");

const aiRoutes = require("./ai/aiRoutes");

/* =========================================================
   EXPRESS CONFIGURATION
========================================================= */

const app = express();

const FRONTEND_URL =
  process.env.FRONTEND_URL || "http://localhost:5173";

app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],
  })
);

app.use(express.json());


// Static image uploads
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    maxAge: "365d",
    immutable: true,
    index: false,
    setHeaders: (res) =>
      res.setHeader("X-Content-Type-Options", "nosniff"),
  })
);


// Health check
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "CmyRoots server running",
  });
});


/* =========================================================
   HTTP SERVER AND SOCKET.IO
========================================================= */

const server = http.createServer(app);

const io = new Server(server, {
  maxHttpBufferSize: MAX_IMAGE_BYTES + 512 * 1024,

  cors: {
    origin: FRONTEND_URL,
    credentials: true,
    methods: ["GET", "POST"],
  },
});
// Lets HTTP routes (e.g. the AI assistant's "send request") notify connected users
app.set("io", io);


/* =========================================================
   AUTHENTICATION ROUTES
========================================================= */

registerAuthRoutes(app, {

  // Runs after a new account is created.
  onNewMember: async (user) => {
    const synced = await syncMembers([
      {
        name: user.username,
        email: user.email,
        gender: user.gender,
      },
    ]);

    if (!synced.ok) throw new Error(synced.error);
     await broadcastTree(io);
  },


  // Runs after a password was reset: every session is gone, so close the open sockets too.
  onPasswordReset: (username) => {
    io.in(`user:${username}`).disconnectSockets(true);
  },


  // Runs after a user logs out.
  onLogout: async (session) => {
    const sockets = await io.fetchSockets();

    for (const socket of sockets) {
      // Disconnect only the socket belonging to this session.
            if ((socket.data?.sessionId ?? socket.sessionId) === session.session_id) {
        socket.disconnect(true);
      }
    }

    console.log(
      `User session ${session.session_id} logged out`
    );
  },

});


/* =========================================================
   MEMBERS API
========================================================= */

app.get(
  "/api/members",
  requireAuth,
  async (req, res) => {
    try {
      const mine = new Set(
        (await getConnectedNames(req.username)).map(
          (name) => name.toLowerCase()
        )
      );

      mine.add(req.username.toLowerCase());

      const all = await listMembers();

      res.json(
        all.filter((member) =>
          mine.has(member.name.toLowerCase())
        )
      );

    } catch (err) {
      console.error(
        "🐘 could not load members:",
        err.message
      );

      res.status(500).json({
        error: "Could not load members",
      });
    }
  }
);


/* =========================================================
   FAMILY TREE REQUEST ROUTES
========================================================= */

// These are separate email-invitation token routes.
// They are intentionally not protected by login sessions.
registerTreeRoutes(app, io, requireAuth);
/* =========================================================
   AI ASSISTANT ROUTES
========================================================= */

app.use("/api/ai", aiRoutes);


/* =========================================================
   ONLINE PRESENCE
========================================================= */

const onlineCount = {};
let presenceTimer = null;

async function sendPresence() {
  try {
    const online = Object.keys(onlineCount);
    const state = await readState();
    const sockets = await io.fetchSockets();
    const perUser = new Map();

    for (const s of sockets) {
      const username = s.data?.username;
      if (!username) continue;

      if (!perUser.has(username)) {
        const family = connectedTo(state, userId(username));
        const names = new Set([username.toLowerCase()]);
        for (const id of family) {
          const name = state.persons[id]?.name;
          if (name) names.add(name.toLowerCase());
        }
        perUser.set(username, online.filter((n) => names.has(n.toLowerCase())));
      }

      s.emit("presence", perUser.get(username));
    }
  } catch (err) {
    console.error("Presence update failed:", err.message);
  }
}


// Debounced so many connects/disconnects at once cause one update
const broadcastPresence = () => {
  clearTimeout(presenceTimer);
  presenceTimer = setTimeout(sendPresence, 300);
};


/* =========================================================
   SOCKET.IO AUTHENTICATION
   Validate HttpOnly session cookie using PostgreSQL
========================================================= */

io.use(async (socket, next) => {
  try {
    // Read cookie from Socket.IO handshake headers.
    const token = getCookieToken({
      headers: socket.handshake.headers,
    });

    if (!token) {
      return next(new Error("unauthorized"));
    }

    // Validate session against PostgreSQL.
    const session = await findSession(token);

    if (!session) {
      return next(new Error("unauthorized"));
    }

    // Attach authenticated account information.
    socket.username = session.username;
    socket.userId = session.user_id;
    socket.email = session.email;
    socket.sessionId = session.session_id;
   socket.data = {
      username: session.username,
      userId: session.user_id,
      email: session.email,
      sessionId: session.session_id,
    };
    return next();

  } catch (err) {
    console.error(
      "Socket authentication failed:",
      err.message
    );

    return next(new Error("unauthorized"));
  }
});


/* =========================================================
   SOCKET.IO CONNECTION
========================================================= */

io.on("connection", (socket) => {
  const { username } = socket;

  // Private user room.
  socket.join(`user:${username}`);

  // Session-specific room.
  socket.join(`session:${socket.sessionId}`);

  // Update online count.
  onlineCount[username] =
    (onlineCount[username] || 0) + 1;

  broadcastPresence();


  /* -------------------------------------------------------
     FAMILY TREE EVENTS
  ------------------------------------------------------- */

  registerTreeHandlers(io, socket);


  /* -------------------------------------------------------
     CHAT HISTORY
  ------------------------------------------------------- */

  // Only people accepted in the family tree appear in the chat.
  const sendChat = async () => {
    try {
      const contacts = await getChatContacts(username);
      socket.data.chatContacts = contacts;
      socket.emit("chat:contacts", contacts);
      socket.emit("history", await getHistory(username, contacts));
    } catch (err) {
      console.error(
        "🐘 could not load chat history:",
        err.message
      );

      socket.emit("history", []);
    }
  };

  sendChat();

  // Asked for by the browser when a new person was added to the chat.
  socket.on("history:get", sendChat);

  // Fresh check, straight from the family tree in the database.
  const canChatWith = async (names) => {
    const contacts = new Set(
      (await getChatContacts(username)).map((n) => n.toLowerCase())
    );

    return names.every((n) => contacts.has(n.toLowerCase()));
  };


  /* -------------------------------------------------------
     GROUP LIST
  ------------------------------------------------------- */

  getGroupsFor(username)
    .then((groups) => {
      socket.emit("groups", groups);
    })
    .catch((err) => {
      console.error(
        "🐘 could not load groups:",
        err.message
      );

      socket.emit("groups", []);
    });


  /* -------------------------------------------------------
     ROOM HELPER
  ------------------------------------------------------- */

  const roomsOf = (names) =>
    [...new Set(names)].map(
      (name) => `user:${name}`
    );


  /* =======================================================
     SEND PRIVATE OR GROUP MESSAGE
  ======================================================= */

  socket.on("message:send", async (payload, ack) => {
    const reply = (result) =>
      typeof ack === "function" && ack(result);

    const { to, groupId, image } = payload || {};

    const text = Array.from(
      String((payload || {}).text || "").trim()
    )
      .slice(0, 2000)
      .join("");

    let imageUrl = null;

    try {
      if (Boolean(to) === Boolean(groupId)) {
        return reply({
          ok: false,
          error: "Choose one person or one group",
        });
      }

      if (!text && !image) {
        return reply({
          ok: false,
          error: "Empty message",
        });
      }

      let recipients;
      let target = null;


      // Group message
      if (groupId) {
        const members = await getGroupMembers(groupId);

        if (!members.includes(username)) {
          return reply({
            ok: false,
            error: "You are not in this group",
          });
        }

        // A two-person group is a private chat, so the same rule applies.
        const others = members.filter((n) => n !== username);

        if (others.length === 1 && !(await canChatWith(others))) {
          return reply({
            ok: false,
            error: `You can only chat with ${others[0]} while you are connected in the family tree`,
          });
        }

        recipients = members;

      } else {

        // Private message
        target = await findUser(to);

        if (!target) {
          return reply({
            ok: false,
            error: "That member does not exist",
          });
        }

        if (!(await canChatWith([target]))) {
          return reply({
            ok: false,
            error: `You can only chat with ${target} while you are connected in the family tree`,
          });
        }

        recipients = [target, username];
      }


      // Image upload
      if (image) {
        const saved = await saveImage(image.data);

        if (saved.error) {
          return reply({
            ok: false,
            error: saved.error,
          });
        }

        imageUrl = saved.url;
      }


      // Save message in PostgreSQL
      const message = await saveMessage({
        from: username,
        to: target,
        groupId: groupId ? String(groupId) : null,
        text,
        imageUrl,
      });


      // Broadcast message
      io.to(roomsOf(recipients)).emit(
        "message:new",
        message
      );

      reply({ ok: true });

    } catch (err) {
      if (imageUrl) {
        removeImage(imageUrl);
      }

      console.error(
        "🐘 could not save message:",
        err.message
      );

      reply({
        ok: false,
        error: "Could not save message",
      });
    }
  });


  /* =======================================================
     CREATE GROUP
  ======================================================= */

  socket.on("group:create", async (payload, ack) => {
    const reply = (result) =>
      typeof ack === "function" && ack(result);

    try {
      const name = Array.from(
        String((payload || {}).name || "")
          .replace(/\s+/g, " ")
          .trim()
      )
        .slice(0, 60)
        .join("");

      const members = (payload || {}).members;

      if (!name) {
        return reply({
          ok: false,
          error: "Please enter a group name",
        });
      }

      if (!Array.isArray(members)) {
        return reply({
          ok: false,
          error: "Choose the members",
        });
      }

      const wanted = members
        .slice(0, 200)
        .map(String)
        .filter((n) => n.toLowerCase() !== username.toLowerCase());

      if (!(await canChatWith(wanted))) {
        return reply({
          ok: false,
          error: "You can only add people who are connected to you in the family tree",
        });
      }

      const result = await createGroup({
        name,
        creator: username,
        members: wanted,
      });

      if (result.error) {
        return reply({
          ok: false,
          error: result.error,
        });
      }

      io.to(roomsOf(result.group.members)).emit(
        "group:new",
        result.group
      );

      reply({
        ok: true,
        group: result.group,
      });

    } catch (err) {
      console.error(
        "🐘 could not create group:",
        err.message
      );

      reply({
        ok: false,
        error: "Could not create group",
      });
    }
  });


  /* =======================================================
     LEAVE GROUP
  ======================================================= */

  socket.on("group:leave", async (payload, ack) => {
    const reply = (result) =>
      typeof ack === "function" && ack(result);

    try {
      const groupId = (payload || {}).groupId;

      const result = await leaveGroup({
        groupId,
        username,
      });

      if (!result) {
        return reply({
          ok: false,
          error: "You are not in this group",
        });
      }

      result.images.forEach(removeImage);

      io.to(`user:${username}`).emit("group:left", {
        groupId: String(groupId),
      });

      if (result.remaining.length) {
        const group = await getGroup(groupId);

        io.to(roomsOf(result.remaining)).emit(
          "group:updated",
          group
        );
      }

      reply({ ok: true });

    } catch (err) {
      console.error(
        "🐘 could not leave group:",
        err.message
      );

      reply({
        ok: false,
        error: "Could not leave group",
      });
    }
  });


  /* =======================================================
     DELETE OWN MESSAGE
  ======================================================= */

  socket.on("message:delete", async ({ id } = {}, ack) => {
    try {
      const deleted = await deleteMessage({
        id,
        username,
      });

      if (!deleted) {
        if (typeof ack === "function") {
          ack({
            ok: false,
            error: "Message not found, or it is not yours",
          });
        }

        return;
      }

      if (deleted.imageUrl) {
        removeImage(deleted.imageUrl);
      }

      const people = deleted.groupId
        ? [
            ...(await getGroupMembers(deleted.groupId)),
            username,
          ]
        : [deleted.to, username];

      io.to(roomsOf(people)).emit(
        "message:deleted",
        {
          id: deleted.id,
        }
      );

      if (typeof ack === "function") {
        ack({ ok: true });
      }

    } catch (err) {
      console.error(
        "🐘 could not delete message:",
        err.message
      );

      if (typeof ack === "function") {
        ack({
          ok: false,
          error: "Could not delete message",
        });
      }
    }
  });


  /* =======================================================
     TYPING INDICATOR
  ======================================================= */

   // Payload is validated: a missing payload used to throw and could crash the server.
  socket.on("typing", (payload) => {
    const { to, isTyping } = payload || {};

    if (typeof to !== "string" || !to.trim() || to.length > 60) return;
    if (!(socket.data.chatContacts || []).includes(to)) return;

    io.to(`user:${to}`).emit("typing", {
      from: username,
      isTyping: Boolean(isTyping),
    });
  });


  /* =======================================================
     DISCONNECT
  ======================================================= */

  socket.on("disconnect", () => {
    onlineCount[username] -= 1;

    if (onlineCount[username] <= 0) {
      delete onlineCount[username];
    }

    broadcastPresence();
  });

});


/* =========================================================
   SERVER STARTUP
========================================================= */

const PORT = process.env.PORT || 4000;

async function start() {
  try {
    await initDb();

  } catch (err) {
    console.error(
      "❌ Could not connect to PostgreSQL:",
      err.message,
      "\nCheck DATABASE_URL in server/.env and ensure PostgreSQL is running."
    );

    process.exit(1);
  }


  /* -------------------------------------------------------
     REMOVE DEMO ACCOUNTS
  ------------------------------------------------------- */

  try {
    const demo = await removeDemoAccounts();

    if (demo.names.length) {
      const removed = await removeMembers(demo.names);
      if (!removed.ok) throw new Error(removed.error);

      demo.images.forEach(removeImage);

      console.log(
        `🧹 removed old demo members: ${demo.names.join(", ")}`
      );
    }


    /* -----------------------------------------------------
       LOAD EXISTING MEMBERS
    ----------------------------------------------------- */

    const members = await listMembers();

    const synced = await syncMembers(members);
    if (!synced.ok) throw new Error(synced.error);

    console.log(
      `👥 ${members.length} members loaded`
    );

  } catch (err) {
    console.error(
      "❌ Database startup operation failed:",
      err.message,
      "\nCheck familyTree.js and database configuration."
    );

    process.exit(1);
  }


  /* -------------------------------------------------------
     START HTTP + SOCKET.IO SERVER
  ------------------------------------------------------- */

  server.listen(PORT, () => {
    console.log(
      `Socket server running on port ${PORT}`
    );
  });
}

start();