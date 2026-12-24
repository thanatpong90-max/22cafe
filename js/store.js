(() => {
  const products = [...window.CAFE_DEMO_PRODUCTS];
  const defaultPromptPayQrUrl = "assets/payment-qr.jpeg";
  const maxImageDataUrlLength = 450000;
  const cart = new Map();
  const formatter = new Intl.NumberFormat("th-TH");
  const labels = {
    temperature: { hot: "ร้อน", iced: "เย็น" },
    sweetness: { normal: "หวานปกติ", less: "หวานน้อย", none: "ไม่หวาน" }
  };
  const orderStatusLabels = {
    new: "รับออเดอร์แล้ว",
    confirmed: "ยืนยันออเดอร์",
    preparing: "กำลังเตรียม",
    ready: "พร้อมรับสินค้า",
    delivering: "กำลังจัดส่ง",
    completed: "เสร็จสิ้น",
    cancelled: "ยกเลิก"
  };
  const orderTrackingStorageKey = "22cafe.order-tracking";
  const memberTrackingStorageKey = "22cafe.member-tracking";
  const productGrid = document.getElementById("product-grid");
  const cartOverlay = document.getElementById("cart-overlay");
  const customizeOverlay = document.getElementById("customize-overlay");
  const checkoutOverlay = document.getElementById("checkout-overlay");
  const orderTrackingOverlay = document.getElementById("order-tracking-overlay");
  const membershipOverlay = document.getElementById("membership-overlay");
  const menuStatus = document.getElementById("menu-status");
  let activeCategory = "all";
  let searchTerm = "";
  let pendingProduct = null;
  let storeSettings = {};
  let cloudMenuIsEmpty = false;
  let storeProductsConnected = false;
  let trackedOrders = readOrderTrackers();
  let orderTrackingStates = new Map();
  let orderTrackingUnsubscribers = new Map();
  let latestOrderTrackingId = "";
  let memberTrackingId = readMemberTracker();
  let memberTrackingState = null;
  let memberTrackingUnsubscribe = null;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function firebaseErrorText(error) {
    const code = error && error.code ? String(error.code) : "";
    const message = error && error.message ? String(error.message) : "ไม่ทราบสาเหตุ";
    if (code === "permission-denied" || /permission denied/i.test(message)) {
      return "Firebase rejected this write (permission-denied). Firestore rules may not be deployed or the submitted fields do not match the rules.";
    }
    if (code === "failed-precondition" || /failed-precondition/i.test(message)) {
      return "Firestore write failed a precondition (failed-precondition).";
    }
    if (code === "unavailable" || /unavailable/i.test(message)) {
      return "Firebase is unavailable or cannot be reached.";
    }
    if (code === "unauthenticated" || /unauthenticated/i.test(message)) {
      return "Firebase authentication is required.";
    }
    return message;
  }

  function readOrderTrackers() {
    try {
      const saved = window.localStorage.getItem(orderTrackingStorageKey);
      const parsed = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(parsed)) throw new Error("ข้อมูลติดตามออเดอร์มีรูปแบบไม่ถูกต้อง");
      return parsed.filter((item) => item
        && typeof item.trackingId === "string"
        && typeof item.orderCode === "string").slice(0, 10);
    } catch (error) {
      showNotice(`อ่านข้อมูลติดตามออเดอร์ไม่สำเร็จ: ${error.message}`);
      return [];
    }
  }

  function readMemberTracker() {
    try {
      return window.localStorage.getItem(memberTrackingStorageKey) || "";
    } catch (error) {
      showNotice(`อ่านข้อมูลสมาชิกบนอุปกรณ์ไม่สำเร็จ: ${error.message}`);
      return "";
    }
  }

  function saveOrderTrackers() {
    try {
      window.localStorage.setItem(orderTrackingStorageKey, JSON.stringify(trackedOrders));
      return true;
    } catch (error) {
      showNotice(`บันทึกรหัสติดตามออเดอร์บนอุปกรณ์ไม่สำเร็จ: ${error.message}`);
      return false;
    }
  }

  function saveMemberTracker(trackingId) {
    try {
      window.localStorage.setItem(memberTrackingStorageKey, trackingId);
      return true;
    } catch (error) {
      showNotice(`บันทึกรหัสติดตามสมาชิกบนอุปกรณ์ไม่สำเร็จ: ${error.message}`);
      return false;
    }
  }

  function imageUrl(image) {
    const value = String(image || "");
    if (value.startsWith("assets/") || /^https?:\/\//i.test(value) || /^data:image\/jpeg;base64,/i.test(value)) return value;
    return "assets/22cafe-logo.png";
  }

  function productOptionsLabel(options) {
    if (!options) return "เบเกอรี่";
    return `${labels.temperature[options.temperature]} · ${labels.sweetness[options.sweetness]}`;
  }

  function cartSubtotal() {
    return Array.from(cart.values()).reduce((sum, item) => {
      return sum + Number(item.product.price) * item.quantity;
    }, 0);
  }

  function renderProducts() {
    const visibleProducts = products.filter((product) => {
      if (product.available === false) return false;
      const name = String(product.name || "");
      const description = String(product.desc || "");
      const matchesCategory = activeCategory === "all" || product.category === activeCategory;
      const matchesSearch = name.toLowerCase().includes(searchTerm) || description.toLowerCase().includes(searchTerm);
      return matchesCategory && matchesSearch;
    });

    if (visibleProducts.length === 0) {
      productGrid.innerHTML = '<div class="empty-results">ไม่พบเมนูที่ค้นหา ลองค้นหาด้วยคำอื่นนะ</div>';
      return;
    }

    productGrid.innerHTML = visibleProducts.map((product) => {
      const id = escapeHtml(product.id);
      const name = escapeHtml(product.name);
      const description = escapeHtml(product.desc);
      const tag = product.tag ? `<span class="tag">${escapeHtml(product.tag)}</span>` : "";
      const disabled = cloudMenuIsEmpty ? "disabled" : "";
      const alt = name;
      return `
        <article class="product-card">
          <div class="product-art">
            ${tag}
            <img class="product-photo" src="${escapeHtml(imageUrl(product.image))}" alt="${alt}" loading="lazy" decoding="async">
          </div>
          <div class="product-info">
            <h3 class="product-name">${name}</h3>
            <p class="product-desc">${description}</p>
            <div class="product-bottom">
              <span class="price">฿${formatter.format(Number(product.price) || 0)}</span>
              <button class="add-button" type="button" data-add="${id}" aria-label="เพิ่ม${name}ลงตะกร้า" ${disabled}>+</button>
            </div>
          </div>
        </article>
      `;
    }).join("");
  }

  function renderCart() {
    const cartItems = document.getElementById("cart-items");
    const entries = Array.from(cart.entries());
    const totalItems = entries.reduce((sum, [, item]) => sum + item.quantity, 0);
    document.getElementById("cart-count").textContent = totalItems;
    document.getElementById("subtotal").textContent = `฿${formatter.format(cartSubtotal())}`;
    document.getElementById("checkout").disabled = entries.length === 0;

    if (entries.length === 0) {
      cartItems.innerHTML = '<div class="cart-empty"><span aria-hidden="true">🛍️</span>ยังไม่มีสินค้าในตะกร้า<br>เลือกเมนูโปรดแล้วมาอร่อยกัน</div>';
      return;
    }

    cartItems.innerHTML = entries.map(([key, item]) => {
      const name = escapeHtml(item.product.name);
      const optionLabel = productOptionsLabel(item.options);
      return `
        <div class="cart-item">
          <div class="cart-item-art" aria-hidden="true"><img src="${escapeHtml(imageUrl(item.product.image))}" alt=""></div>
          <div>
            <h3 class="cart-item-name">${name}</h3>
            <span class="cart-item-price">${escapeHtml(optionLabel)} · ฿${formatter.format(Number(item.product.price) * item.quantity)}</span>
          </div>
          <div class="qty-control" aria-label="จำนวน ${name}">
            <button type="button" data-key="${escapeHtml(key)}" data-delta="-1" aria-label="ลดจำนวน">−</button>
            <span>${item.quantity}</span>
            <button type="button" data-key="${escapeHtml(key)}" data-delta="1" aria-label="เพิ่มจำนวน">+</button>
          </div>
        </div>
      `;
    }).join("");
  }

  function addToCart(product, options) {
    const optionKey = options ? `${options.temperature}-${options.sweetness}` : "none";
    const key = `${product.id}-${optionKey}`;
    const item = cart.get(key);
    cart.set(key, { product, options, quantity: item ? item.quantity + 1 : 1 });
    renderCart();
    showNotice(`เพิ่ม${product.name}ลงตะกร้าแล้ว`);
  }

  function showNotice(message) {
    const notice = document.getElementById("notice");
    notice.textContent = message;
    notice.classList.add("show");
    window.setTimeout(() => notice.classList.remove("show"), 2800);
  }

  function renderTrackedOrders() {
    const list = document.getElementById("tracked-orders");
    if (trackedOrders.length === 0) {
      list.innerHTML = '<div class="tracking-empty">ยังไม่มีออเดอร์ที่ติดตาม<br>สถานะจะแสดงที่นี่หลังยืนยันสั่งซื้อ</div>';
      return;
    }

    list.innerHTML = trackedOrders.map((order) => {
      const state = orderTrackingStates.get(order.trackingId);
      const label = state && state.status
        ? orderStatusLabels[state.status] || "ไม่ทราบสถานะ"
        : state && state.error ? "โหลดสถานะไม่สำเร็จ" : "กำลังโหลดสถานะ...";
      const detail = state && state.error ? `<p>${escapeHtml(state.error)}</p>` : "";
      const received = state && state.received === true;
      const canConfirm = state && ["ready", "delivering", "completed"].includes(state.status) && !received;
      const receivedDetail = received ? '<p class="tracking-status">ลูกค้ายืนยันได้รับออเดอร์แล้ว</p>' : "";
      const confirmButton = canConfirm
        ? `<button class="checkout-button confirm-order-received" type="button" data-confirm-received="${escapeHtml(order.trackingId)}">ยืนยันได้รับออเดอร์แล้ว</button>`
        : "";
      return `<article class="tracking-card"><p><strong>ออเดอร์ #${escapeHtml(order.orderCode)}</strong></p><p>สถานะ: <span class="tracking-status">${escapeHtml(label)}</span></p>${receivedDetail}${detail}${confirmButton}</article>`;
    }).join("");
  }

  document.getElementById("tracked-orders").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-confirm-received]");
    if (!button) return;
    const backend = window.CafeFirebase;
    if (!backend || !backend.ready) return;
    button.disabled = true;
    button.textContent = "กำลังบันทึก...";
    try {
      await backend.confirmOrderReceived(button.dataset.confirmReceived);
      showNotice("บันทึกยืนยันได้รับออเดอร์แล้ว");
    } catch (error) {
      showNotice(`ยืนยันรับออเดอร์ไม่สำเร็จ: ${firebaseErrorText(error)}`);
      button.disabled = false;
      button.textContent = "ยืนยันได้รับออเดอร์แล้ว";
    }
  });

  function renderLatestOrderStatus() {
    const target = document.getElementById("latest-order-status");
    if (!target || !latestOrderTrackingId) return;
    const state = orderTrackingStates.get(latestOrderTrackingId);
    target.textContent = state && state.status
      ? orderStatusLabels[state.status] || "ไม่ทราบสถานะ"
      : state && state.error ? "โหลดสถานะไม่สำเร็จ" : "กำลังโหลดสถานะ...";
  }

  function subscribeOrderTracker(order) {
    const backend = window.CafeFirebase;
    if (!backend || !backend.ready || orderTrackingUnsubscribers.has(order.trackingId)) return;
    orderTrackingUnsubscribers.set(order.trackingId, () => {});
    try {
      const unsubscribe = backend.watchOrderStatus(order.trackingId, (status) => {
        orderTrackingStates.set(order.trackingId, status
          ? { status: status.status, received: status.received === true }
          : { error: "ไม่พบข้อมูลสถานะของออเดอร์นี้" });
        renderTrackedOrders();
        renderLatestOrderStatus();
      }, (error) => {
        orderTrackingStates.set(order.trackingId, { error: error.message });
        renderTrackedOrders();
        renderLatestOrderStatus();
      });
      orderTrackingUnsubscribers.set(order.trackingId, unsubscribe);
    } catch (error) {
      orderTrackingUnsubscribers.delete(order.trackingId);
      orderTrackingStates.set(order.trackingId, { error: error.message });
      showNotice(`ติดตามสถานะออเดอร์ไม่สำเร็จ: ${error.message}`);
    }
  }

  function rememberOrder(orderId, trackingId) {
    const tracker = {
      trackingId,
      orderCode: String(orderId).slice(-8).toUpperCase()
    };
    trackedOrders = [tracker, ...trackedOrders.filter((item) => item.trackingId !== trackingId)].slice(0, 10);
    const activeTrackingIds = new Set(trackedOrders.map((item) => item.trackingId));
    orderTrackingUnsubscribers.forEach((unsubscribe, id) => {
      if (activeTrackingIds.has(id)) return;
      unsubscribe();
      orderTrackingUnsubscribers.delete(id);
      orderTrackingStates.delete(id);
    });
    latestOrderTrackingId = trackingId;
    saveOrderTrackers();
    subscribeOrderTracker(tracker);
    renderTrackedOrders();
  }

  function renderMembershipStatus() {
    const form = document.getElementById("membership-form");
    const card = document.getElementById("membership-status-card");
    form.hidden = Boolean(memberTrackingId);
    card.hidden = !memberTrackingId;
    if (!memberTrackingId) return;

    const state = memberTrackingState;
    const status = state && state.status;
    const label = state && state.error
      ? "ตรวจสอบสถานะสมาชิกไม่ได้"
      : status === "approved" ? "เจ้าของร้านรับเป็นสมาชิกแล้ว" : "รอเจ้าของร้านตรวจสอบและรับเป็นสมาชิก";
    card.replaceChildren();
    const title = document.createElement("p");
    title.innerHTML = `<strong>${escapeHtml(label)}</strong>`;
    card.appendChild(title);
    if (state && state.error) {
      const error = document.createElement("p");
      error.textContent = `ตรวจสอบสถานะไม่สำเร็จ: ${state.error}`;
      card.appendChild(error);
    } else if (!state) {
      const loading = document.createElement("p");
      loading.textContent = "กำลังตรวจสอบสถานะคำขอ...";
      card.appendChild(loading);
    } else if (!status) {
      const missing = document.createElement("p");
      missing.textContent = "ไม่พบข้อมูลสถานะสมาชิก";
      card.appendChild(missing);
    }
  }

  function subscribeMemberTracker() {
    const backend = window.CafeFirebase;
    if (!memberTrackingId || !backend || !backend.ready || memberTrackingUnsubscribe) return;
    memberTrackingUnsubscribe = () => {};
    try {
      memberTrackingUnsubscribe = backend.watchMemberStatus(memberTrackingId, (status) => {
        memberTrackingState = status ? { status: status.status } : { error: "ไม่พบข้อมูลสถานะสมาชิก" };
        renderMembershipStatus();
      }, (error) => {
        memberTrackingState = { error: error.message };
        renderMembershipStatus();
      });
    } catch (error) {
      memberTrackingUnsubscribe = null;
      memberTrackingState = { error: error.message };
      renderMembershipStatus();
      showNotice(`ติดตามสถานะสมาชิกไม่สำเร็จ: ${error.message}`);
    }
  }

  function connectCustomerTracking() {
    trackedOrders.forEach(subscribeOrderTracker);
    subscribeMemberTracker();
    renderTrackedOrders();
    renderMembershipStatus();
  }

  function showCheckoutError(message) {
    const error = document.getElementById("checkout-error");
    error.textContent = message;
    error.hidden = false;
  }

  function hideCheckoutError() {
    const error = document.getElementById("checkout-error");
    error.textContent = "";
    error.hidden = true;
  }

  function openOverlay(overlay) {
    overlay.classList.add("open");
    overlay.setAttribute("aria-hidden", "false");
  }

  function closeOverlay(overlay, focusId) {
    overlay.classList.remove("open");
    overlay.setAttribute("aria-hidden", "true");
    if (focusId) document.getElementById(focusId).focus();
  }

  function openCustomizer(product) {
    pendingProduct = product;
    document.getElementById("customize-product-name").textContent = `${product.name} · ฿${formatter.format(product.price)}`;
    document.querySelector('#customize-form input[name="temperature"][value="iced"]').checked = true;
    document.querySelector('#customize-form input[name="sweetness"][value="normal"]').checked = true;
    openOverlay(customizeOverlay);
    document.getElementById("close-customize").focus();
  }

  function currentDeliveryFee() {
    if (document.getElementById("fulfillment").value !== "delivery") return 0;
    const fee = Number(storeSettings.deliveryFee);
    return Number.isFinite(fee) && fee > 0 ? fee : 0;
  }

  function updateCheckoutTotal() {
    const deliveryFee = currentDeliveryFee();
    const total = cartSubtotal() + deliveryFee;
    document.getElementById("checkout-total").textContent = `฿${formatter.format(total)}`;
    document.getElementById("delivery-fee-label").textContent = deliveryFee > 0
      ? `(รวมค่าส่ง ฿${formatter.format(deliveryFee)})`
      : "";
    const amountInput = document.getElementById("payment-amount");
    if (!amountInput.value || amountInput.dataset.auto === "true") {
      amountInput.value = total.toFixed(2);
      amountInput.dataset.auto = "true";
    }
  }

  function safePublicUrl(value) {
    const url = String(value || "").trim();
    if (url.startsWith("assets/")) return url;
    if (url.length <= maxImageDataUrlLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/i.test(url)) return url;
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" ? url : "";
    } catch (error) {
      return "";
    }
  }

  function promptPayQrUrl() {
    return safePublicUrl(storeSettings.promptPayQrUrl) || defaultPromptPayQrUrl;
  }

  function renderPaymentInfo() {
    const target = document.getElementById("payment-info");
    if (document.getElementById("payment-method").value === "bank") {
      const bankName = escapeHtml(storeSettings.bankName || "");
      const accountName = escapeHtml(storeSettings.accountName || "");
      const accountNumber = escapeHtml(storeSettings.accountNumber || "");
      if (!bankName && !accountName && !accountNumber) {
        target.textContent = "เจ้าของร้านยังไม่ได้ตั้งค่าบัญชีรับโอน กรุณาติดต่อร้านก่อนชำระเงิน";
        return;
      }
      target.innerHTML = `
        <p><strong>ธนาคาร:</strong> ${bankName || "—"}</p>
        <p><strong>ชื่อบัญชี:</strong> ${accountName || "—"}</p>
        <p><strong>เลขบัญชี:</strong> ${accountNumber || "—"}</p>
      `;
      return;
    }

    const qrUrl = promptPayQrUrl();
    const promptPayId = escapeHtml(storeSettings.promptPayId || "");
    target.innerHTML = `<p>สแกน QR เพื่อชำระเงิน${promptPayId ? ` · PromptPay ${promptPayId}` : ""}</p>`;
    const image = document.createElement("img");
    let usingDefaultImage = qrUrl === defaultPromptPayQrUrl;
    image.alt = "QR สำหรับชำระเงิน";
    image.addEventListener("error", () => {
      if (!usingDefaultImage) {
        usingDefaultImage = true;
        image.src = defaultPromptPayQrUrl;
        return;
      }
      image.remove();
      const error = document.createElement("p");
      error.textContent = "โหลดรูป QR ไม่สำเร็จ กรุณาติดต่อร้าน";
      target.appendChild(error);
    });
    image.src = qrUrl;
    target.appendChild(image);
  }

  async function loadStoreSettings() {
    const backend = window.CafeFirebase;
    if (!backend || !backend.ready) return;
    try {
      storeSettings = await backend.getStoreSettings();
      renderPaymentInfo();
      updateCheckoutTotal();
    } catch (error) {
      showCheckoutError(`โหลดข้อมูลชำระเงินไม่สำเร็จ: ${error.message}`);
    }
  }

  function setLocalDateTimeNow() {
    const input = document.getElementById("payment-time");
    if (input.value) return;
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    input.value = now.toISOString().slice(0, 16);
  }

  async function openCheckout() {
    if (cart.size === 0) return;
    closeOverlay(cartOverlay);
    document.getElementById("checkout-fields").hidden = false;
    document.getElementById("checkout-actions").hidden = false;
    document.getElementById("checkout-success").hidden = true;
    document.getElementById("checkout-form").reset();
    document.getElementById("delivery-address-field").hidden = true;
    document.getElementById("delivery-address").required = false;
    document.getElementById("payment-amount").dataset.auto = "true";
    setLocalDateTimeNow();
    hideCheckoutError();
    renderPaymentInfo();
    updateCheckoutTotal();
    openOverlay(checkoutOverlay);
    document.getElementById("close-checkout").focus();

    const backend = window.CafeFirebase;
    const submitButton = document.getElementById("place-order");
    if (!backend || !backend.ready) {
      submitButton.disabled = true;
      showCheckoutError(backend && backend.error
        ? `ระบบเชื่อมต่อ Firebase ไม่สำเร็จ: ${backend.error.message}`
        : "ระบบยังไม่พร้อมรับออเดอร์ กรุณาตั้งค่า Firebase ก่อน");
      return;
    }
    submitButton.disabled = false;
    await loadStoreSettings();
  }

  function updateMenuFromFirebase(items) {
    cloudMenuIsEmpty = items.length === 0;
    if (items.length > 0) {
      products.splice(0, products.length, ...items);
      menuStatus.textContent = "";
      menuStatus.hidden = true;
    } else {
      menuStatus.textContent = "ยังไม่มีเมนูใน Firebase — ให้เจ้าของร้านเข้าสู่ระบบและเพิ่มเมนูตัวอย่าง";
      menuStatus.hidden = false;
    }
    renderProducts();
  }

  function connectStoreBackend() {
    const backend = window.CafeFirebase;
    if (!backend || !backend.configured) {
      menuStatus.textContent = "โหมดตัวอย่าง — ตั้งค่า Firebase ก่อนเปิดรับออเดอร์จริง";
      menuStatus.hidden = false;
      return;
    }
    if (backend.error) {
      menuStatus.textContent = `เชื่อมต่อ Firebase ไม่สำเร็จ: ${backend.error.message}`;
      menuStatus.hidden = false;
      return;
    }
    if (!backend.ready) return;
    connectCustomerTracking();
    if (storeProductsConnected) return;
    storeProductsConnected = true;
    try {
      backend.watchProducts(updateMenuFromFirebase, (error) => {
        menuStatus.textContent = `โหลดเมนูจากร้านไม่สำเร็จ: ${error.message}`;
        menuStatus.hidden = false;
      });
    } catch (error) {
      storeProductsConnected = false;
      menuStatus.textContent = `โหลดเมนูจากร้านไม่สำเร็จ: ${error.message}`;
      menuStatus.hidden = false;
    }
  }

  document.getElementById("filters").addEventListener("click", (event) => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    activeCategory = button.dataset.category;
    document.querySelectorAll(".filter").forEach((filter) => filter.classList.toggle("active", filter === button));
    renderProducts();
  });

  document.getElementById("search").addEventListener("input", (event) => {
    searchTerm = event.target.value.trim().toLowerCase();
    renderProducts();
  });

  productGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add]");
    if (!button || cloudMenuIsEmpty) return;
    const product = products.find((item) => String(item.id) === button.dataset.add);
    if (!product) {
      showNotice("ไม่พบเมนูนี้ กรุณาโหลดหน้าใหม่");
      return;
    }
    if (product.category === "bakery") addToCart(product, null);
    else openCustomizer(product);
  });

  document.getElementById("customize-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!pendingProduct) return;
    const options = {
      temperature: document.querySelector('#customize-form input[name="temperature"]:checked').value,
      sweetness: document.querySelector('#customize-form input[name="sweetness"]:checked').value
    };
    addToCart(pendingProduct, options);
    pendingProduct = null;
    closeOverlay(customizeOverlay, "open-cart");
  });

  document.getElementById("cart-items").addEventListener("click", (event) => {
    const button = event.target.closest("[data-key]");
    if (!button) return;
    const key = button.dataset.key;
    const item = cart.get(key);
    if (!item) return;
    const nextQuantity = item.quantity + Number(button.dataset.delta);
    if (nextQuantity <= 0) cart.delete(key);
    else cart.set(key, { ...item, quantity: nextQuantity });
    renderCart();
  });

  function openCart() {
    openOverlay(cartOverlay);
    document.getElementById("close-cart").focus();
  }

  function openOrderTracking() {
    renderTrackedOrders();
    openOverlay(orderTrackingOverlay);
    document.getElementById("close-order-tracking").focus();
  }

  function openMembership() {
    document.getElementById("membership-error").hidden = true;
    renderMembershipStatus();
    subscribeMemberTracker();
    openOverlay(membershipOverlay);
    document.getElementById("close-membership").focus();
  }

  function closeCart() {
    closeOverlay(cartOverlay, "open-cart");
  }

  document.getElementById("open-cart").addEventListener("click", openCart);
  document.getElementById("open-order-tracking").addEventListener("click", openOrderTracking);
  document.getElementById("open-membership").addEventListener("click", openMembership);
  document.getElementById("close-cart").addEventListener("click", closeCart);
  document.getElementById("close-order-tracking").addEventListener("click", () => closeOverlay(orderTrackingOverlay, "open-order-tracking"));
  document.getElementById("close-membership").addEventListener("click", () => closeOverlay(membershipOverlay, "open-membership"));
  document.getElementById("close-customize").addEventListener("click", () => closeOverlay(customizeOverlay, "open-cart"));
  document.getElementById("close-checkout").addEventListener("click", () => closeOverlay(checkoutOverlay, "open-cart"));
  cartOverlay.addEventListener("click", (event) => {
    if (event.target === cartOverlay) closeCart();
  });
  customizeOverlay.addEventListener("click", (event) => {
    if (event.target === customizeOverlay) closeOverlay(customizeOverlay, "open-cart");
  });
  checkoutOverlay.addEventListener("click", (event) => {
    if (event.target === checkoutOverlay) closeOverlay(checkoutOverlay, "open-cart");
  });
  orderTrackingOverlay.addEventListener("click", (event) => {
    if (event.target === orderTrackingOverlay) closeOverlay(orderTrackingOverlay, "open-order-tracking");
  });
  membershipOverlay.addEventListener("click", (event) => {
    if (event.target === membershipOverlay) closeOverlay(membershipOverlay, "open-membership");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (checkoutOverlay.classList.contains("open")) closeOverlay(checkoutOverlay, "open-cart");
    else if (customizeOverlay.classList.contains("open")) closeOverlay(customizeOverlay, "open-cart");
    else if (cartOverlay.classList.contains("open")) closeCart();
    else if (orderTrackingOverlay.classList.contains("open")) closeOverlay(orderTrackingOverlay, "open-order-tracking");
    else if (membershipOverlay.classList.contains("open")) closeOverlay(membershipOverlay, "open-membership");
  });

  document.getElementById("checkout").addEventListener("click", openCheckout);
  document.getElementById("fulfillment").addEventListener("change", (event) => {
    const delivery = event.target.value === "delivery";
    document.getElementById("delivery-address-field").hidden = !delivery;
    document.getElementById("delivery-address").required = delivery;
    updateCheckoutTotal();
  });
  document.getElementById("payment-method").addEventListener("change", renderPaymentInfo);
  document.getElementById("payment-amount").addEventListener("input", (event) => {
    event.target.dataset.auto = "false";
  });

  document.getElementById("membership-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const errorElement = document.getElementById("membership-error");
    const backend = window.CafeFirebase;
    errorElement.hidden = true;
    if (!backend || !backend.ready) {
      errorElement.textContent = "ระบบยังไม่พร้อมสมัครสมาชิก กรุณาลองใหม่ภายหลัง";
      errorElement.hidden = false;
      return;
    }

    const submitButton = document.getElementById("submit-membership");
    submitButton.disabled = true;
    submitButton.textContent = "กำลังส่งคำขอ...";
    try {
      const request = await backend.createMemberRequest({
        name: document.getElementById("member-name").value.trim(),
        phone: document.getElementById("member-phone").value.trim()
      });
      memberTrackingId = request.trackingId;
      memberTrackingState = null;
      saveMemberTracker(memberTrackingId);
      renderMembershipStatus();
      subscribeMemberTracker();
    } catch (error) {
      errorElement.textContent = `ส่งคำขอสมัครสมาชิกไม่สำเร็จ: ${firebaseErrorText(error)}${error && error.code ? ` [${error.code}]` : ""}`;
      errorElement.hidden = false;
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "ยืนยันสมัครสมาชิก";
    }
  });

  document.getElementById("checkout-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideCheckoutError();
    const backend = window.CafeFirebase;
    if (!backend || !backend.ready) {
      showCheckoutError("ระบบยังไม่พร้อมรับออเดอร์ กรุณาตั้งค่า Firebase ก่อน");
      return;
    }

    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const submitButton = document.getElementById("place-order");
    submitButton.disabled = true;
    submitButton.textContent = "กำลังส่งออเดอร์...";

    try {
      const fulfillment = document.getElementById("fulfillment").value;
      const subtotal = cartSubtotal();
      const deliveryFee = currentDeliveryFee();
      const total = subtotal + deliveryFee;
      const paymentMethod = document.getElementById("payment-method").value;
      const paymentAmount = Number(document.getElementById("payment-amount").value);
      if (paymentMethod === "bank" && (!storeSettings.bankName || !storeSettings.accountName || !storeSettings.accountNumber)) {
        throw new Error("ร้านยังตั้งค่าบัญชีรับโอนไม่ครบ กรุณาติดต่อร้านก่อน");
      }
      if (paymentMethod === "promptpay" && !promptPayQrUrl()) {
        throw new Error("ร้านยังตั้งค่ารูป PromptPay QR กรุณาติดต่อร้านก่อน");
      }
      if (Math.abs(paymentAmount - total) > 0.009) {
        throw new Error(`ยอดที่กรอกไม่ตรงกับยอดชำระ ฿${formatter.format(total)}`);
      }
      const items = Array.from(cart.values()).map(({ product, quantity, options }) => ({
        productId: String(product.id),
        name: String(product.name),
        unitPrice: Number(product.price),
        quantity,
        options: options ? { ...options } : null
      }));
      const createdOrder = await backend.createOrder({
        customerName: document.getElementById("customer-name").value.trim(),
        phone: document.getElementById("customer-phone").value.trim(),
        fulfillment,
        deliveryAddress: fulfillment === "delivery"
          ? document.getElementById("delivery-address").value.trim()
          : "",
        items,
        subtotal,
        deliveryFee,
        total,
        paymentMethod,
        paymentReference: document.getElementById("payment-reference").value.trim(),
        paymentAmount,
        paymentTime: document.getElementById("payment-time").value,
        status: "new",
        paymentStatus: "review"
      });
      rememberOrder(createdOrder.id, createdOrder.trackingId);

      cart.clear();
      renderCart();
      document.getElementById("checkout-fields").hidden = true;
      document.getElementById("checkout-actions").hidden = true;
      const success = document.getElementById("checkout-success");
      success.innerHTML = `<span aria-hidden="true">✓</span><strong>ส่งออเดอร์ให้ร้านแล้ว</strong><span>รหัสออเดอร์ ${escapeHtml(createdOrder.id.slice(-8).toUpperCase())}</span><p>สถานะ: <strong id="latest-order-status">กำลังโหลดสถานะ...</strong></p><button class="checkout-button" id="open-order-tracking-from-success" type="button">ติดตามออเดอร์</button><br><button class="checkout-button" id="finish-order" type="button">กลับไปเลือกเมนู</button>`;
      success.hidden = false;
      renderLatestOrderStatus();
      document.getElementById("open-order-tracking-from-success").addEventListener("click", () => {
        closeOverlay(checkoutOverlay);
        openOrderTracking();
      });
      document.getElementById("finish-order").addEventListener("click", () => {
        closeOverlay(checkoutOverlay, "open-cart");
      });
    } catch (error) {
      showCheckoutError(`ส่งออเดอร์ไม่สำเร็จ: ${firebaseErrorText(error)}${error && error.code ? ` [${error.code}]` : ""}`);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "ส่งออเดอร์ให้ร้านตรวจสอบ";
    }
  });

  renderProducts();
  renderCart();
  connectStoreBackend();
  window.addEventListener("cafe-firebase-ready", connectStoreBackend);
  window.addEventListener("cafe-firebase-error", connectStoreBackend);
})();
