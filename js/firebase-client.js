(function () {
  const state = {
    configured: false,
    ready: false,
    error: null,
    auth: null,
    db: null
  };
  window.CafeFirebase = state;

  const config = window.CAFE_FIREBASE_CONFIG || {};
  const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"];
  const isConfigured = requiredKeys.every((key) => {
    const value = config[key];
    return typeof value === "string" && value.length > 0 && !value.startsWith("REPLACE_");
  });

  if (!isConfigured) return;
  state.configured = true;

  function loadSdk(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://www.gstatic.com/firebasejs/11.10.0/firebase-${name}-compat.js`;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`โหลด Firebase SDK (${name}) ไม่สำเร็จ`));
      document.head.appendChild(script);
    });
  }

  function announceReady() {
    window.dispatchEvent(new Event("cafe-firebase-ready"));
  }

  async function requireOwner() {
    const user = state.auth.currentUser;
    if (!user) throw new Error("กรุณาเข้าสู่ระบบเจ้าของร้าน");
    const adminDocument = await state.db.collection("admins").doc(user.uid).get();
    if (!adminDocument.exists || adminDocument.data().active !== true) {
      throw new Error("บัญชีนี้ยังไม่ได้รับสิทธิ์เจ้าของร้าน");
    }
    return user;
  }

  async function initialize() {
    await loadSdk("app");
    const appCheckSiteKey = String(config.appCheckSiteKey || "").trim();
    if (appCheckSiteKey && !appCheckSiteKey.startsWith("REPLACE_")) {
      await loadSdk("app-check");
    }
    await loadSdk("auth");
    await loadSdk("firestore");
    firebase.initializeApp(config);
    if (appCheckSiteKey && !appCheckSiteKey.startsWith("REPLACE_")) {
      firebase.appCheck().activate(
        new firebase.appCheck.ReCaptchaV3Provider(appCheckSiteKey),
        true
      );
    }
    state.auth = firebase.auth();
    state.db = firebase.firestore();
    state.ready = true;

    Object.assign(state, {
      signIn: async (email, password) => {
        const result = await state.auth.signInWithEmailAndPassword(email, password);
        try {
          await requireOwner();
        } catch (error) {
          await state.auth.signOut();
          throw error;
        }
        return result.user;
      },
      signOut: () => state.auth.signOut(),
      getOwner: requireOwner,
      watchProducts: (onData, onError) => state.db.collection("products")
        .orderBy("name")
        .onSnapshot((snapshot) => {
          onData(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })));
        }, onError),
      watchOrders: (onData, onError) => state.db.collection("orders")
        .orderBy("createdAt", "desc")
        .onSnapshot((snapshot) => {
          onData(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })));
        }, onError),
      watchOrderStatus: (trackingId, onData, onError) => state.db.collection("orderStatus")
        .doc(String(trackingId))
        .onSnapshot((document) => {
          onData(document.exists ? document.data() : null);
        }, onError),
      watchMembers: (onData, onError) => state.db.collection("members")
        .orderBy("createdAt", "desc")
        .onSnapshot((snapshot) => {
          onData(snapshot.docs.map((document) => ({ ...document.data(), id: document.id })));
        }, onError),
      watchMemberStatus: (trackingId, onData, onError) => state.db.collection("memberStatus")
        .doc(String(trackingId))
        .onSnapshot((document) => {
          onData(document.exists ? document.data() : null);
        }, onError),
      getStoreSettings: async () => {
        const document = await state.db.collection("settings").doc("store").get();
        return document.exists ? document.data() : {};
      },
      saveStoreSettings: async (settings) => {
        await requireOwner();
        await state.db.collection("settings").doc("store").set(settings, { merge: true });
      },
      saveProduct: async (product) => {
        await requireOwner();
        const { id, ...fields } = product;
        if (id) {
          await state.db.collection("products").doc(String(id)).set(fields);
          return String(id);
        }
        const document = await state.db.collection("products").add(fields);
        return document.id;
      },
      deleteProduct: async (id) => {
        await requireOwner();
        await state.db.collection("products").doc(String(id)).delete();
      },
      seedDemoProducts: async (products) => {
        await requireOwner();
        const batch = state.db.batch();
        products.forEach((product) => {
          const { id, ...fields } = product;
          batch.set(state.db.collection("products").doc(String(id)), fields);
        });
        await batch.commit();
      },
      createOrder: async (order) => {
        const orderRef = state.db.collection("orders").doc();
        const trackingRef = state.db.collection("orderStatus").doc();
        const batch = state.db.batch();
        batch.set(orderRef, {
          ...order,
          trackingId: trackingRef.id,
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        batch.set(trackingRef, {
          orderId: orderRef.id,
          status: order.status,
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        await batch.commit();
        return { id: orderRef.id, trackingId: trackingRef.id };
      },
      updateOrder: async (id, status, paymentStatus) => {
        await requireOwner();
        const orderRef = state.db.collection("orders").doc(String(id));
        await state.db.runTransaction(async (transaction) => {
          const orderDocument = await transaction.get(orderRef);
          if (!orderDocument.exists) throw new Error("ไม่พบออเดอร์นี้");

          const order = orderDocument.data();
          let trackingRef = null;
          if (order.trackingId) {
            trackingRef = state.db.collection("orderStatus").doc(String(order.trackingId));
            const trackingDocument = await transaction.get(trackingRef);
            if (!trackingDocument.exists) throw new Error("ไม่พบข้อมูลติดตามสถานะของออเดอร์นี้");
          }

          const updatedAt = firebase.firestore.FieldValue.serverTimestamp();
          transaction.update(orderRef, { status, paymentStatus, updatedAt });
          if (trackingRef) transaction.update(trackingRef, { status, updatedAt });
        });
      },
      confirmOrderReceived: async (trackingId) => {
        if (typeof trackingId !== "string" || trackingId.length < 16 || trackingId.length > 40) {
          throw new Error("รหัสติดตามออเดอร์ไม่ถูกต้อง");
        }
        await state.db.collection("orderStatus").doc(trackingId).set({
          received: true,
          receivedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      },
      createMemberRequest: async (member) => {
        const memberRef = state.db.collection("members").doc();
        const trackingRef = state.db.collection("memberStatus").doc();
        const batch = state.db.batch();
        batch.set(memberRef, {
          ...member,
          trackingId: trackingRef.id,
          status: "pending",
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        batch.set(trackingRef, {
          memberId: memberRef.id,
          status: "pending",
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        await batch.commit();
        return { id: memberRef.id, trackingId: trackingRef.id };
      },
      approveMember: async (id) => {
        await requireOwner();
        const memberRef = state.db.collection("members").doc(String(id));
        await state.db.runTransaction(async (transaction) => {
          const memberDocument = await transaction.get(memberRef);
          if (!memberDocument.exists) throw new Error("ไม่พบคำขอสมาชิกนี้");

          const member = memberDocument.data();
          if (!member.trackingId) throw new Error("ไม่พบรหัสติดตามสถานะสมาชิก");
          const trackingRef = state.db.collection("memberStatus").doc(String(member.trackingId));
          const trackingDocument = await transaction.get(trackingRef);
          if (!trackingDocument.exists) throw new Error("ไม่พบข้อมูลติดตามสถานะสมาชิก");

          const updatedAt = firebase.firestore.FieldValue.serverTimestamp();
          transaction.update(memberRef, { status: "approved", updatedAt });
          transaction.update(trackingRef, { status: "approved", updatedAt });
        });
      },
      registerOwnerDeviceToken: async (token) => {
        const user = await requireOwner();
        if (typeof token !== "string" || token.length < 20 || token.length > 4096) {
          throw new Error("รหัสแจ้งเตือนไม่ถูกต้อง");
        }
        await state.db.collection("ownerDeviceTokens").doc(token).set({
          ownerUid: user.uid,
          token,
          platform: "android",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      },
      subscribeToAuth: (callback) => state.auth.onAuthStateChanged(callback)
    });

    announceReady();
  }

  initialize().catch((error) => {
    state.error = error;
    window.dispatchEvent(new CustomEvent("cafe-firebase-error", { detail: error }));
  });
})();
