(() => {
  const $ = (id) => document.getElementById(id);
  const formatter = new Intl.NumberFormat("th-TH");
  const orderStatuses = {
    new: "ออเดอร์ใหม่",
    confirmed: "ยืนยันออเดอร์",
    preparing: "กำลังเตรียม",
    ready: "พร้อมรับ",
    delivering: "กำลังจัดส่ง",
    completed: "เสร็จสิ้น",
    cancelled: "ยกเลิก"
  };
  const paymentStatuses = {
    review: "รอตรวจสอบ",
    paid: "ชำระแล้ว",
    rejected: "ยอดไม่ถูกต้อง"
  };
  const memberStatuses = {
    pending: "รอรับเป็นสมาชิก",
    approved: "เป็นสมาชิกแล้ว"
  };
  const temperatureNames = { hot: "ร้อน", iced: "เย็น" };
  const sweetnessNames = { normal: "หวานปกติ", less: "หวานน้อย", none: "ไม่หวาน" };
  const maxImageDataUrlLength = 450000;
  let currentProducts = [];
  let unsubscribers = [];
  let dashboardStarted = false;
  let seenOrderIds = null;
  let seenMemberIds = null;
  let alertSoundEnabled = false;
  let alertAudioContext = null;
  const receivedStatusByTrackingId = new Map();
  const receivedStatusUnsubscribers = new Map();
  let currentOrdersForReceipt = [];

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function imageUrl(image) {
    const value = String(image || "");
    if (value.startsWith("assets/") || /^https:\/\//i.test(value) || /^data:image\/jpeg;base64,/i.test(value)) return value;
    return "assets/22cafe-logo.png";
  }

  function showMessage(element, message, isError) {
    element.textContent = message;
    element.classList.toggle("error", Boolean(isError));
    element.hidden = false;
  }

  function hideMessage(element) {
    element.hidden = true;
    element.textContent = "";
    element.classList.remove("error");
  }

  function showSetup(message) {
    $("setup-message").textContent = message;
    $("setup-notice").hidden = false;
    $("login-view").hidden = true;
    $("dashboard").hidden = true;
  }

  function showLogin() {
    $("setup-notice").hidden = true;
    $("login-view").hidden = false;
    $("dashboard").hidden = true;
  }

  function showDashboard(user) {
    $("setup-notice").hidden = true;
    $("login-view").hidden = true;
    $("dashboard").hidden = false;
    $("owner-email").textContent = user.email || "";
  }

  function showPushMessage(message, isError) {
    const element = $("push-notification-message");
    element.textContent = message;
    element.classList.toggle("error", Boolean(isError));
  }

  function imageReferenceIsValid(value) {
    return !value
      || value.startsWith("assets/")
      || /^https:\/\//i.test(value)
        || (value.length <= maxImageDataUrlLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
  }

  async function compressImageFile(file) {
    if (!file.type.startsWith("image/")) throw new Error("กรุณาเลือกไฟล์รูปภาพ");
    if (file.size > 20 * 1024 * 1024) throw new Error("ไฟล์รูปใหญ่เกิน 20 MB กรุณาเลือกรูปที่เล็กลง");

    const objectUrl = URL.createObjectURL(file);
    try {
      const sourceImage = new Image();
      await new Promise((resolve, reject) => {
        sourceImage.onload = resolve;
        sourceImage.onerror = () => reject(new Error("เปิดไฟล์รูปนี้ไม่ได้ กรุณาเลือก JPG หรือ PNG"));
        sourceImage.src = objectUrl;
      });

      const initialScale = Math.min(1, 1200 / Math.max(sourceImage.naturalWidth, sourceImage.naturalHeight));
      let width = Math.max(1, Math.round(sourceImage.naturalWidth * initialScale));
      let height = Math.max(1, Math.round(sourceImage.naturalHeight * initialScale));
      const canvas = document.createElement("canvas");

      for (let attempt = 0; attempt < 6; attempt += 1) {
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("เตรียมพื้นที่ประมวลผลรูปภาพไม่ได้");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        context.drawImage(sourceImage, 0, 0, width, height);

        for (const quality of [0.82, 0.72, 0.62, 0.52, 0.42]) {
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          if (dataUrl.length <= maxImageDataUrlLength) return dataUrl;
        }

        width = Math.max(1, Math.round(width * 0.8));
        height = Math.max(1, Math.round(height * 0.8));
      }

      throw new Error("บีบอัดรูปให้มีขนาดเหมาะสมไม่ได้ กรุณาเลือกรูปที่เล็กลง");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function updateProductImagePreview(value) {
    const preview = $("product-image-preview");
    const image = String(value || "").trim();
    preview.hidden = !image;
    preview.onerror = () => {
      preview.hidden = true;
    };
    if (image) preview.src = imageUrl(image);
    else preview.removeAttribute("src");
  }

  function updatePaymentQrPreview(value) {
    const preview = $("promptpay-qr-preview");
    const image = String(value || "").trim();
    preview.hidden = !image || !imageReferenceIsValid(image);
    preview.onerror = () => {
      preview.hidden = true;
    };
    if (!preview.hidden) preview.src = imageUrl(image);
    else preview.removeAttribute("src");
  }

  async function handleProductImageSelection(event) {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;

    const submit = $("product-form").querySelector('button[type="submit"]');
    submit.disabled = true;
    showMessage($("product-message"), "กำลังเตรียมรูปภาพ...", false);
    try {
      const dataUrl = await compressImageFile(file);
      $("product-image").value = "";
      $("product-image-data").value = dataUrl;
      updateProductImagePreview(dataUrl);
      showMessage($("product-message"), "เลือกรูปแล้ว กดบันทึกเมนูเพื่อใช้งาน", false);
    } catch (error) {
      showMessage($("product-message"), `เตรียมรูปไม่สำเร็จ: ${error.message}`, true);
    } finally {
      submit.disabled = false;
    }
  }

  async function handlePaymentQrSelection(event) {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;

    const submit = $("settings-form").querySelector('button[type="submit"]');
    submit.disabled = true;
    showMessage($("settings-message"), "กำลังเตรียมรูป QR...", false);
    try {
      const dataUrl = await compressImageFile(file);
      $("promptpay-qr").value = "";
      $("promptpay-qr-data").value = dataUrl;
      updatePaymentQrPreview(dataUrl);
      showMessage($("settings-message"), "เลือกรูป QR แล้ว กดบันทึกการตั้งค่าเพื่อใช้งาน", false);
    } catch (error) {
      showMessage($("settings-message"), `เตรียมรูป QR ไม่สำเร็จ: ${error.message}`, true);
    } finally {
      submit.disabled = false;
    }
  }

  function resetProductForm() {
    $("product-form").reset();
    $("product-id").value = "";
    $("product-image-data").value = "";
    $("product-image-camera").value = "";
    $("product-image-file").value = "";
    updateProductImagePreview("");
    $("product-available").checked = true;
    $("product-category").value = "coffee";
  }

  function renderProducts(products) {
    currentProducts = products;
    const list = $("product-list");
    $("seed-menu").hidden = products.length > 0;
    if (products.length === 0) {
      list.innerHTML = '<div class="record-empty">ยังไม่มีเมนูในระบบ กด “เพิ่มเมนูตัวอย่าง” เพื่อเริ่มต้น</div>';
      return;
    }

    list.innerHTML = products.map((product) => `
      <article class="record-card">
        <div class="record-head">
          <div>
            <h3>${escapeHtml(product.name)}${product.available === false ? " · ปิดขาย" : ""}</h3>
            <p>${escapeHtml(product.desc || "")}</p>
            <span class="record-price">฿${formatter.format(Number(product.price) || 0)}</span>
          </div>
          <img class="record-photo" src="${escapeHtml(imageUrl(product.image))}" alt="">
        </div>
        <div class="record-actions">
          <button type="button" data-edit-product="${escapeHtml(product.id)}">แก้ไข</button>
          <button class="danger-button" type="button" data-delete-product="${escapeHtml(product.id)}">ลบ</button>
        </div>
      </article>
    `).join("");
  }

  function formatDate(value) {
    if (!value || typeof value.toDate !== "function") return "กำลังบันทึกเวลา";
    return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" }).format(value.toDate());
  }

  function orderStatusOptions(selected) {
    return Object.entries(orderStatuses).map(([value, label]) => {
      return `<option value="${value}" ${selected === value ? "selected" : ""}>${label}</option>`;
    }).join("");
  }

  function paymentStatusOptions(selected) {
    return Object.entries(paymentStatuses).map(([value, label]) => {
      return `<option value="${value}" ${selected === value ? "selected" : ""}>${label}</option>`;
    }).join("");
  }

  function playArrivalAlert() {
    if (!alertSoundEnabled || !alertAudioContext) return;
    const now = alertAudioContext.currentTime;
    [880, 1174].forEach((frequency, index) => {
      const start = now + index * 0.16;
      const oscillator = alertAudioContext.createOscillator();
      const gain = alertAudioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      oscillator.connect(gain);
      gain.connect(alertAudioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.15);
    });
  }

  function orderItemsText(items) {
    if (!Array.isArray(items)) return "ไม่พบรายการสินค้า";
    return items.map((item) => {
      if (!item || typeof item !== "object") return "รายการสินค้าไม่ถูกต้อง";
      const options = item.options
        ? ` (${temperatureNames[item.options.temperature] || ""}, ${sweetnessNames[item.options.sweetness] || ""})`
        : "";
      return `${escapeHtml(item.name)}${escapeHtml(options)} × ${Number(item.quantity) || 0} — ฿${formatter.format((Number(item.unitPrice) || 0) * (Number(item.quantity) || 0))}`;
    }).join("<br>");
  }

  function renderOrders(orders) {
    currentOrdersForReceipt = orders;
    const list = $("orders-list");
    const currentIds = new Set(orders.map((order) => String(order.id)));
    if (seenOrderIds && orders.some((order) => !seenOrderIds.has(String(order.id)))) playArrivalAlert();
    seenOrderIds = currentIds;
    if (orders.length === 0) {
      list.innerHTML = '<div class="record-empty">ยังไม่มีออเดอร์</div>';
      return;
    }

    list.innerHTML = orders.map((order) => {
      const orderCode = escapeHtml(String(order.id).slice(-8).toUpperCase());
      const fulfillment = order.fulfillment === "delivery" ? "จัดส่ง" : "รับที่ร้าน";
      const paymentMethod = order.paymentMethod === "promptpay" ? "PromptPay QR" : "โอนธนาคาร";
      if (order.trackingId && !receivedStatusUnsubscribers.has(order.trackingId)) {
        try {
          const unsubscribe = window.CafeFirebase.watchOrderStatus(order.trackingId, (status) => {
            receivedStatusByTrackingId.set(order.trackingId, status || null);
            renderOrders(currentOrdersForReceipt);
          }, () => {});
          receivedStatusUnsubscribers.set(order.trackingId, unsubscribe);
        } catch (error) {
          receivedStatusByTrackingId.delete(order.trackingId);
        }
      }
      const received = order.trackingId && receivedStatusByTrackingId.get(order.trackingId)?.received === true;
      return `
        <article class="record-card">
          <div class="record-head">
            <div>
              <h3>ออเดอร์ #${orderCode}</h3>
              <p>${escapeHtml(formatDate(order.createdAt))} · ${fulfillment}</p>
            </div>
            <span class="record-price">฿${formatter.format(Number(order.total) || 0)}</span>
          </div>
          <p><strong>${escapeHtml(order.customerName)}</strong> · <a href="tel:${escapeHtml(order.phone)}">${escapeHtml(order.phone)}</a></p>
          ${order.deliveryAddress ? `<p>ที่อยู่: ${escapeHtml(order.deliveryAddress)}</p>` : ""}
          <p>${orderItemsText(order.items)}</p>
          <p class="order-reference">ชำระผ่าน ${paymentMethod} · สถานะ: ${paymentStatuses[order.paymentStatus] || "ไม่ทราบ"}<br>ยอดแจ้งโอน ฿${formatter.format(Number(order.paymentAmount) || 0)} · ${escapeHtml(order.paymentTime || "")}<br>เลขอ้างอิง: ${escapeHtml(order.paymentReference || "—")}</p>
          ${received ? '<p class="member-status">ลูกค้ายืนยันได้รับออเดอร์แล้ว</p>' : ""}
          <div class="record-actions">
            <select aria-label="สถานะออเดอร์" data-order-status="${escapeHtml(order.id)}">${orderStatusOptions(order.status)}</select>
            <select aria-label="สถานะชำระเงิน" data-payment-status="${escapeHtml(order.id)}">${paymentStatusOptions(order.paymentStatus)}</select>
            <button type="button" data-save-order="${escapeHtml(order.id)}">บันทึกสถานะ</button>
          </div>
        </article>
      `;
    }).join("");
  }

  function renderMembers(members) {
    const list = $("members-list");
    const currentIds = new Set(members.map((member) => String(member.id)));
    if (seenMemberIds && members.some((member) => !seenMemberIds.has(String(member.id)))) playArrivalAlert();
    seenMemberIds = currentIds;
    if (members.length === 0) {
      list.innerHTML = '<div class="record-empty">ยังไม่มีคำขอสมัครสมาชิก</div>';
      return;
    }

    list.innerHTML = members.map((member) => {
      const isPending = member.status === "pending";
      return `
        <article class="record-card">
          <div class="record-head">
            <div>
              <h3>${escapeHtml(member.name)}</h3>
              <p>${escapeHtml(formatDate(member.createdAt))}</p>
            </div>
            <span class="member-status">${memberStatuses[member.status] || "ไม่ทราบสถานะ"}</span>
          </div>
          <p>เบอร์โทร: <a href="tel:${escapeHtml(member.phone)}">${escapeHtml(member.phone)}</a></p>
          ${isPending ? `<div class="record-actions"><button type="button" data-approve-member="${escapeHtml(member.id)}">รับเป็นสมาชิก</button></div>` : ""}
        </article>
      `;
    }).join("");
  }

  function fillSettings(settings) {
    $("bank-name").value = settings.bankName || "";
    $("account-name").value = settings.accountName || "";
    $("account-number").value = settings.accountNumber || "";
    $("promptpay-id").value = settings.promptPayId || "";
    const qrUrl = String(settings.promptPayQrUrl || "").trim();
    const uploadedQr = qrUrl.length <= maxImageDataUrlLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(qrUrl);
    const visibleQrUrl = !qrUrl || /^https:\/\/drive\.google\.com\/file\/d\//i.test(qrUrl)
      ? "assets/payment-qr.jpeg"
      : qrUrl;
    $("promptpay-qr").value = uploadedQr ? "" : visibleQrUrl;
    $("promptpay-qr-data").value = uploadedQr ? qrUrl : "";
    updatePaymentQrPreview(uploadedQr ? qrUrl : visibleQrUrl);
    $("delivery-fee").value = Number(settings.deliveryFee) || 0;
  }

  async function loadSettings() {
    try {
      fillSettings(await window.CafeFirebase.getStoreSettings());
    } catch (error) {
      showMessage($("settings-message"), `โหลดการตั้งค่าไม่สำเร็จ: ${error.message}`, true);
    }
  }

  function startDashboard(user) {
    if (dashboardStarted) return;
    dashboardStarted = true;
    showDashboard(user);
    hideMessage($("login-message"));
    if (window.CafeNotifications && typeof window.CafeNotifications.requestPushToken === "function") {
      showPushMessage("กำลังขออนุญาตตั้งค่าการแจ้งเตือนออเดอร์บนอุปกรณ์นี้...", false);
      window.CafeNotifications.requestPushToken();
    } else {
      showPushMessage("การแจ้งเตือนเมื่อปิดหน้าจอต้องเปิดแอป Android และอนุญาตการแจ้งเตือน", false);
    }
    unsubscribers.push(
      window.CafeFirebase.watchProducts(
        renderProducts,
        (error) => showMessage($("product-message"), `โหลดเมนูไม่สำเร็จ: ${error.message}`, true)
      )
    );
    unsubscribers.push(
      window.CafeFirebase.watchOrders(
        renderOrders,
        (error) => showMessage($("orders-message"), `โหลดออเดอร์ไม่สำเร็จ: ${error.message}`, true)
      )
    );
    unsubscribers.push(
      window.CafeFirebase.watchMembers(
        renderMembers,
        (error) => showMessage($("members-message"), `โหลดคำขอสมาชิกไม่สำเร็จ: ${error.message}`, true)
      )
    );
    loadSettings();
  }

  function stopDashboard() {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    unsubscribers = [];
    receivedStatusUnsubscribers.forEach((unsubscribe) => unsubscribe());
    receivedStatusUnsubscribers.clear();
    receivedStatusByTrackingId.clear();
    currentOrdersForReceipt = [];
    dashboardStarted = false;
    currentProducts = [];
    seenOrderIds = null;
    seenMemberIds = null;
  }

  function initializeAuth() {
    const backend = window.CafeFirebase;
    if (!backend || !backend.configured) {
      showSetup("ยังไม่ได้ตั้งค่า Firebase Web App กรุณาทำตามคู่มือและใส่ค่าใน firebase-config.js");
      return;
    }
    if (backend.error) {
      showSetup(`เชื่อมต่อ Firebase ไม่สำเร็จ: ${backend.error.message}`);
      return;
    }
    if (!backend.ready) return;

    backend.subscribeToAuth(async (user) => {
      if (!user) {
        stopDashboard();
        showLogin();
        return;
      }
      try {
        await backend.getOwner();
        startDashboard(user);
      } catch (error) {
        stopDashboard();
        showLogin();
        showMessage($("login-message"), error.message, true);
        await backend.signOut();
      }
    });
  }

  window.CafeFirebase.receiveFcmToken = async (token) => {
    try {
      await window.CafeFirebase.registerOwnerDeviceToken(token);
      showPushMessage("เปิดรับการแจ้งเตือนออเดอร์บนอุปกรณ์นี้แล้ว", false);
    } catch (error) {
      showPushMessage(`ตั้งค่าการแจ้งเตือนไม่สำเร็จ: ${error.message}`, true);
    }
  };
  window.CafeFirebase.receiveFcmTokenError = (message) => {
    showPushMessage(`การแจ้งเตือนยังไม่พร้อม: ${message}`, true);
  };

  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideMessage($("login-message"));
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.CafeFirebase.signIn($("login-email").value.trim(), $("login-password").value);
    } catch (error) {
      showMessage($("login-message"), `เข้าสู่ระบบไม่สำเร็จ: ${error.message}`, true);
    } finally {
      submit.disabled = false;
    }
  });

  $("sign-out").addEventListener("click", async () => {
    try {
      await window.CafeFirebase.signOut();
    } catch (error) {
      showMessage($("orders-message"), `ออกจากระบบไม่สำเร็จ: ${error.message}`, true);
    }
  });

  $("toggle-alert-sound").addEventListener("click", async () => {
    const button = $("toggle-alert-sound");
    if (alertSoundEnabled) {
      alertSoundEnabled = false;
      button.textContent = "เปิดเสียงแจ้งเตือน";
      button.setAttribute("aria-pressed", "false");
      $("alert-sound-message").textContent = "ปิดเสียงแจ้งเตือนแล้ว";
      return;
    }

    try {
      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextConstructor) throw new Error("เบราว์เซอร์นี้ไม่รองรับเสียงแจ้งเตือน");
      if (!alertAudioContext) alertAudioContext = new AudioContextConstructor();
      await alertAudioContext.resume();
      if (alertAudioContext.state !== "running") throw new Error("เบราว์เซอร์ยังไม่อนุญาตให้เล่นเสียง");
      alertSoundEnabled = true;
      button.textContent = "ปิดเสียงแจ้งเตือน";
      button.setAttribute("aria-pressed", "true");
      $("alert-sound-message").textContent = "เปิดเสียงแล้ว จะแจ้งเมื่อมีออเดอร์หรือคำขอสมาชิกใหม่ขณะเปิดหน้านี้";
      playArrivalAlert();
    } catch (error) {
      $("alert-sound-message").textContent = `เปิดเสียงไม่สำเร็จ: ${error.message}`;
      showMessage($("orders-message"), `เปิดเสียงแจ้งเตือนไม่สำเร็จ: ${error.message}`, true);
    }
  });

  $("product-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideMessage($("product-message"));
    const image = $("product-image-data").value || $("product-image").value.trim();
    if (!imageReferenceIsValid(image)) {
      showMessage($("product-message"), "รูปภาพต้องเป็น URL https, path assets/ หรือรูปที่เลือกจากอุปกรณ์", true);
      return;
    }
    const product = {
      id: $("product-id").value || null,
      name: $("product-name").value.trim(),
      desc: $("product-desc").value.trim(),
      price: Number($("product-price").value),
      category: $("product-category").value,
      image,
      tag: "",
      available: $("product-available").checked
    };
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.CafeFirebase.saveProduct(product);
      resetProductForm();
      showMessage($("product-message"), "บันทึกเมนูเรียบร้อย", false);
    } catch (error) {
      showMessage($("product-message"), `บันทึกเมนูไม่สำเร็จ: ${error.message}`, true);
    } finally {
      submit.disabled = false;
    }
  });

  $("product-list").addEventListener("click", async (event) => {
    const editButton = event.target.closest("[data-edit-product]");
    if (editButton) {
      const product = currentProducts.find((item) => String(item.id) === editButton.dataset.editProduct);
      if (!product) {
        showMessage($("product-message"), "ไม่พบเมนูนี้ อาจถูกลบไปแล้ว", true);
        return;
      }
      $("product-id").value = product.id;
      $("product-name").value = product.name || "";
      $("product-desc").value = product.desc || "";
      $("product-price").value = product.price || "";
      $("product-category").value = product.category || "coffee";
      const productImage = String(product.image || "");
      const isUploadedImage = /^data:image\/jpeg;base64,/i.test(productImage);
      $("product-image").value = isUploadedImage ? "" : productImage;
      $("product-image-data").value = isUploadedImage ? productImage : "";
      updateProductImagePreview(productImage);
      $("product-available").checked = product.available !== false;
      $("product-form").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const deleteButton = event.target.closest("[data-delete-product]");
    if (!deleteButton) return;
    const product = currentProducts.find((item) => String(item.id) === deleteButton.dataset.deleteProduct);
    if (!product || !window.confirm(`ลบเมนู “${product.name}” หรือไม่?`)) return;
    try {
      await window.CafeFirebase.deleteProduct(product.id);
      showMessage($("product-message"), "ลบเมนูเรียบร้อย", false);
    } catch (error) {
      showMessage($("product-message"), `ลบเมนูไม่สำเร็จ: ${error.message}`, true);
    }
  });

  $("capture-product-image").addEventListener("click", () => $("product-image-camera").click());
  $("choose-product-image").addEventListener("click", () => $("product-image-file").click());
  $("product-image-camera").addEventListener("change", handleProductImageSelection);
  $("product-image-file").addEventListener("change", handleProductImageSelection);
  $("product-image").addEventListener("input", () => {
    $("product-image-data").value = "";
    updateProductImagePreview($("product-image").value);
  });
  $("choose-promptpay-qr").addEventListener("click", () => $("promptpay-qr-file").click());
  $("promptpay-qr-file").addEventListener("change", handlePaymentQrSelection);
  $("promptpay-qr").addEventListener("input", () => {
    $("promptpay-qr-data").value = "";
    updatePaymentQrPreview($("promptpay-qr").value);
  });

  $("reset-product").addEventListener("click", resetProductForm);

  $("seed-menu").addEventListener("click", async () => {
    if (currentProducts.length > 0) {
      showMessage($("product-message"), "มีเมนูในระบบแล้ว จึงไม่เขียนทับข้อมูลเดิม", true);
      return;
    }
    const button = $("seed-menu");
    button.disabled = true;
    try {
      await window.CafeFirebase.seedDemoProducts(window.CAFE_DEMO_PRODUCTS);
      showMessage($("product-message"), "เพิ่มเมนูตัวอย่างเรียบร้อย แก้ไขราคาและรายละเอียดต่อได้", false);
    } catch (error) {
      showMessage($("product-message"), `เพิ่มเมนูตัวอย่างไม่สำเร็จ: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  $("orders-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-save-order]");
    if (!button) return;
    const id = button.dataset.saveOrder;
    const status = document.querySelector(`[data-order-status="${CSS.escape(id)}"]`).value;
    const paymentStatus = document.querySelector(`[data-payment-status="${CSS.escape(id)}"]`).value;
    button.disabled = true;
    try {
      await window.CafeFirebase.updateOrder(id, status, paymentStatus);
      showMessage($("orders-message"), "บันทึกสถานะออเดอร์เรียบร้อย", false);
    } catch (error) {
      showMessage($("orders-message"), `บันทึกสถานะไม่สำเร็จ: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  $("members-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-approve-member]");
    if (!button) return;
    button.disabled = true;
    try {
      await window.CafeFirebase.approveMember(button.dataset.approveMember);
      showMessage($("members-message"), "รับลูกค้าเป็นสมาชิกเรียบร้อย", false);
    } catch (error) {
      showMessage($("members-message"), `รับสมาชิกไม่สำเร็จ: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  $("settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideMessage($("settings-message"));
    const qrUrl = $("promptpay-qr-data").value || $("promptpay-qr").value.trim();
    if (!imageReferenceIsValid(qrUrl)) {
      showMessage($("settings-message"), "รูป QR ต้องเป็น URL https, path assets/ หรือรูปที่เลือกจากอุปกรณ์", true);
      return;
    }
    const settings = {
      bankName: $("bank-name").value.trim(),
      accountName: $("account-name").value.trim(),
      accountNumber: $("account-number").value.trim(),
      promptPayId: $("promptpay-id").value.trim(),
      promptPayQrUrl: qrUrl,
      deliveryFee: Number($("delivery-fee").value)
    };
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await window.CafeFirebase.saveStoreSettings(settings);
      showMessage($("settings-message"), "บันทึกข้อมูลรับชำระเงินและค่าจัดส่งเรียบร้อย", false);
    } catch (error) {
      showMessage($("settings-message"), `บันทึกการตั้งค่าไม่สำเร็จ: ${error.message}`, true);
    } finally {
      submit.disabled = false;
    }
  });

  window.addEventListener("cafe-firebase-ready", initializeAuth);
  window.addEventListener("cafe-firebase-error", initializeAuth);
  initializeAuth();
})();
