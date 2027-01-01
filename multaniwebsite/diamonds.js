import { sbClient, state, Toast, Loader, Sound, escapeHTML } from './config.js';
import { syncAuthAndProfile } from './auth.js';

function openDeliveryProofViewer(imageUrl, playerTitle = 'Delivery Proof') {
  if (!imageUrl) return;

  document.getElementById('mff-proof-viewer-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'mff-proof-viewer-modal';
  modal.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 999999;
    background: rgba(4, 7, 14, 0.97);
    display: flex;
    flex-direction: column;
    user-select: none;
    -webkit-user-select: none;
  `;

  modal.innerHTML = `
    <div style="
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:8px;
      padding:10px 12px;
      background:rgba(12, 18, 30, 0.95);
      border-bottom:1px solid rgba(0, 240, 255, 0.25);
      color:#fff;
    ">
      <div style="min-width:0;flex:1;">
        <div style="font-family:var(--font-gaming);font-size:13px;font-weight:800;color:var(--accent-cyan);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escapeHTML(playerTitle)}
        </div>
        <div style="font-size:10px;color:#94a3b8;">Pinch, double-tap ya + / - se zoom karein</div>
      </div>

      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button id="mff-proof-zoom-out" type="button" style="width:30px;height:30px;border-radius:8px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:16px;font-weight:800;cursor:pointer;">−</button>
        <button id="mff-proof-zoom-reset" type="button" style="height:30px;padding:0 9px;border-radius:8px;background:rgba(0,240,255,0.14);border:1px solid rgba(0,240,255,0.45);color:#00f0ff;font-size:11px;font-weight:800;cursor:pointer;">100%</button>
        <button id="mff-proof-zoom-in" type="button" style="width:30px;height:30px;border-radius:8px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:16px;font-weight:800;cursor:pointer;">+</button>
        <button id="mff-proof-close" type="button" style="width:32px;height:30px;border-radius:8px;background:rgba(255,70,36,0.22);border:1px solid rgba(255,70,36,0.6);color:#ff6b4a;font-size:15px;font-weight:900;cursor:pointer;">✕</button>
      </div>
    </div>

    <div id="mff-proof-stage" style="
      flex:1;
      width:100%;
      height:100%;
      overflow:hidden;
      display:flex;
      align-items:center;
      justify-content:center;
      position:relative;
      touch-action:none;
      padding:8px;
    ">
      <img
        id="mff-proof-image"
        src="${escapeHTML(imageUrl)}"
        alt="Delivery Proof"
        decoding="async"
        style="
          max-width:100%;
          max-height:100%;
          width:auto;
          height:auto;
          object-fit:contain;
          border-radius:8px;
          transform-origin:center center;
          transition:transform 0.08s ease-out;
          will-change:transform;
        "
      />
    </div>
  `;

  document.body.appendChild(modal);

  const stage = document.getElementById('mff-proof-stage');
  const img = document.getElementById('mff-proof-image');
  const resetBtn = document.getElementById('mff-proof-zoom-reset');

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let lastTapTime = 0;

  function renderTransform() {
    if (scale <= 1) {
      scale = 1;
      tx = 0;
      ty = 0;
    }
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    if (resetBtn) {
      resetBtn.textContent = `${Math.round(scale * 100)}%`;
    }
  }

  function setZoom(nextScale) {
    scale = Math.min(4.5, Math.max(1, Number(nextScale.toFixed(2))));
    if (scale === 1) {
      tx = 0;
      ty = 0;
    }
    renderTransform();
  }

  function getTouchesDistance(touches) {
    return Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY
    );
  }

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      isDragging = false;
      pinchStartDist = getTouchesDistance(e.touches);
      pinchStartScale = scale;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapTime < 280) {
        setZoom(scale > 1 ? 1 : 2.3);
        lastTapTime = 0;
        return;
      }
      lastTapTime = now;

      if (scale > 1) {
        isDragging = true;
        dragStartX = e.touches[0].clientX - tx;
        dragStartY = e.touches[0].clientY - ty;
      }
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchStartDist > 0) {
      e.preventDefault();
      const dist = getTouchesDistance(e.touches);
      setZoom(pinchStartScale * (dist / pinchStartDist));
    } else if (e.touches.length === 1 && isDragging && scale > 1) {
      e.preventDefault();
      tx = e.touches[0].clientX - dragStartX;
      ty = e.touches[0].clientY - dragStartY;
      renderTransform();
    }
  }, { passive: false });

  stage.addEventListener('touchend', () => {
    isDragging = false;
    pinchStartDist = 0;
  }, { passive: true });

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setZoom(scale + delta);
  }, { passive: false });

  document.getElementById('mff-proof-zoom-in').onclick = () => setZoom(scale + 0.4);
  document.getElementById('mff-proof-zoom-out').onclick = () => setZoom(scale - 0.4);
  resetBtn.onclick = () => setZoom(1);
  document.getElementById('mff-proof-close').onclick = () => modal.remove();
}

window.openDeliveryProofViewer = openDeliveryProofViewer;

function openDiamondOrderSlip(slip) {
  document.getElementById('mff-diamond-slip-modal')?.remove();

  const statusText = String(slip.status || 'PENDING').toUpperCase();
  const rows = [
    ['Request / Order ID', slip.requestId ? `#${slip.requestId}` : 'N/A'],
    ['Free Fire UID', slip.uid || 'N/A'],
    ['Free Fire Name (IGN)', slip.ign || 'N/A'],
    ['Username', slip.username || 'N/A'],
    ['Account Email', slip.email || 'N/A'],
    ['Account User ID', slip.userId || 'N/A'],
    ['Package ID', slip.packageId != null ? `#${slip.packageId}` : 'N/A'],
    ['Diamonds', `${slip.diamonds ?? 0} 💎`],
    ['Coins Deducted', `${slip.coins ?? 0} Coins`],
    ['Created At', slip.createdAt || new Date().toLocaleString()],
    ['Delivery Proof', 'Pending Admin Approval']
  ];

  const rowsHtml = rows.map(([label, value]) => `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:7px 0;border-bottom:1px dashed rgba(255,255,255,0.12);font-size:12px;">
      <span style="color:#94a3b8;flex-shrink:0;">${escapeHTML(String(label))}</span>
      <strong style="color:#fff;text-align:right;word-break:break-word;">${escapeHTML(String(value))}</strong>
    </div>
  `).join('');

  const modal = document.createElement('div');
  modal.id = 'mff-diamond-slip-modal';
  modal.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 999999;
    background: rgba(3, 6, 12, 0.86);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
  `;

  modal.innerHTML = `
    <div style="
      width: 100%;
      max-width: 390px;
      max-height: 90vh;
      overflow-y: auto;
      background: linear-gradient(165deg, #111827, #0b101b);
      border: 1.5px solid rgba(255, 190, 0, 0.55);
      border-radius: 16px;
      box-shadow: 0 18px 45px rgba(0, 0, 0, 0.65);
      color: #fff;
      padding: 14px;
    ">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.12);">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-family:var(--font-gaming);font-size:13px;font-weight:800;color:var(--accent-gold);letter-spacing:0.4px;">
            ORDER SLIP
          </span>
          <span style="
            font-size:10px;
            font-weight:800;
            letter-spacing:0.6px;
            padding:3px 9px;
            border-radius:999px;
            background:rgba(255,190,0,0.2);
            border:1px solid rgba(255,190,0,0.65);
            color:#ffbe00;
          ">
            ${escapeHTML(statusText)}
          </span>
        </div>

        <button id="mff-slip-close-x" type="button" aria-label="Close slip" style="
          width:30px;
          height:30px;
          border-radius:8px;
          background:rgba(255,70,36,0.18);
          border:1px solid rgba(255,70,36,0.55);
          color:#ff6b4a;
          font-size:15px;
          font-weight:900;
          cursor:pointer;
          flex-shrink:0;
        ">✕</button>
      </div>

      <div style="margin-top:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:4px 12px;">
        ${rowsHtml}
      </div>

      <div style="margin-top:10px;font-size:11px;color:#cbd5e1;text-align:center;line-height:1.45;">
        Order lag geya he. Status check karne ke liye <strong>My History</strong> mein dekhein.
      </div>

      <button id="mff-slip-ok-btn" type="button" class="btn btn-primary" style="
        width:100%;
        margin-top:12px;
        padding:10px;
        font-size:13px;
        font-weight:800;
        border-radius:10px;
        background:linear-gradient(135deg, #ffbe00, #ff7700);
        color:#090d16;
        cursor:pointer;
      ">
        OK
      </button>
    </div>
  `;

  document.body.appendChild(modal);

  const closeSlip = () => modal.remove();
  document.getElementById('mff-slip-close-x').onclick = closeSlip;
  document.getElementById('mff-slip-ok-btn').onclick = closeSlip;
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeSlip();
  });
}

export async function renderDiamondsShop() {
  if (!state.currentUser) {
    window.Router.navigate('login');
    return;
  }

  let packages = [];
  try {
    const { data } = await sbClient.from('diamond_packages').select('*').eq('is_active', true).order('diamond_count', { ascending: true });
    packages = data || [];
  } catch (e) {
    console.error(e);
  }

  const packagesGridHtml = packages.length ? packages.map(pkg => `
    <div style="background:var(--bg-card); border:1.5px solid #ff770044; border-radius:var(--radius); padding:14px; text-align:center; display:flex; flex-direction:column; justify-content:space-between;">
      <div>
        <div style="font-family:var(--font-gaming); font-size:24px; font-weight:800; color:var(--accent-gold); margin-bottom:4px;">${pkg.diamond_count} 💎</div>
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">Price: <strong style="color:#fff;">${pkg.coin_price} Coins</strong></div>
      </div>
      <button onclick="window.requestDiamondPurchase(${pkg.id})" class="btn btn-primary" style="padding:8px; font-size:12px; background:linear-gradient(135deg, #ff7700, #ff4624);">
        BUY NOW
      </button>
    </div>
  `).join('') : '<p style="color:var(--text-dim); text-align:center;">No diamond packages available.</p>';

  document.getElementById('app-view').innerHTML = `
    <div class="view-container">
      <div style="background:linear-gradient(135deg, rgba(255,190,0,0.15), rgba(255,70,36,0.1)); border:1.5px solid var(--accent-gold); border-radius:var(--radius); padding:14px; margin-bottom:16px; box-shadow:0 4px 15px rgba(255,190,0,0.2);">
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
          <i class="fa-solid fa-triangle-exclamation" style="color:var(--accent-gold); font-size:16px;"></i>
          <span style="font-family:var(--font-gaming); font-size:14px; font-weight:800; color:var(--accent-gold); text-transform:uppercase;">VIP Important Notice</span>
        </div>
        <p style="font-size:11px; color:#fff; line-height:1.5;">
          Diamond purchase karne se pehle apni profile mein <strong>Free Fire UID aur Game Name (IGN)</strong> bilkul drust check kar lein. Agar details ghalat hui aur diamonds kisi aur account mein chale gaye, toh <strong>admin ki koi zimedari nahi hogi</strong>.
        </p>
      </div>

      <div class="section-title"><span><i class="fa-solid fa-gem text-gold"></i> Buy Free Fire Diamonds</span></div>
      <div style="display:grid; grid-template-columns: repeat(2, 1fr); gap:10px; margin-bottom:20px;">
        ${packagesGridHtml}
      </div>

      <div class="section-title"><span>📜 Diamond History Center</span></div>
      <div style="display:flex; gap:16px; justify-content:center; margin-top:10px;">
        <div id="action-btn-my" class="cat-item" onclick="window.Router.navigate('diamond_history')">
          <div class="cat-circle" style="background:linear-gradient(135deg, #1f293d, #0f131a); border-color:var(--accent-gold);"><i class="fa-solid fa-clock-rotate-left text-gold"></i></div>
          <span class="cat-label">My History</span>
        </div>
        <div id="action-btn-public" class="cat-item" onclick="window.Router.navigate('diamond_public_deliveries')">
          <div class="cat-circle" style="background:linear-gradient(135deg, #1f293d, #0f131a); border-color:var(--accent-cyan);"><i class="fa-solid fa-globe text-accent"></i></div>
          <span class="cat-label">Public Deliveries</span>
        </div>
      </div>
    </div>
  `;
}

export async function renderDiamondHistoryPage(type) {
  if (!state.currentUser) {
    window.Router.navigate('login');
    return;
  }

  const titleText = type === 'my' ? "My Diamond History" : "Public Diamond Deliveries";
  let contentHtml = '';

  if (type === 'my') {
    const { data } = await sbClient.from('diamond_requests').select('*').eq('user_id', state.currentUser.id).order('created_at', { ascending: false });
    const list = data || [];
    contentHtml = list.length ? list.map(req => `
      <div class="tx-item" style="border-left: 3px solid ${req.status === 'delivered' ? 'var(--success)' : (req.status === 'rejected' ? 'var(--danger)' : 'var(--accent-gold)')};">
        <div class="tx-info">
          <h4>${req.diamonds} Diamonds 💎</h4>
          <span>UID: ${escapeHTML(req.free_fire_uid)} (${escapeHTML(req.game_name)})<br>${new Date(req.created_at).toLocaleString()}</span>
        </div>
        <div style="text-align:right;">
          <div style="font-family:var(--font-gaming); font-size:14px; color:var(--danger); font-weight:bold;">-${req.coins_deducted} Coins</div>
          <span style="font-size:10px; padding:2px 8px; border-radius:6px; font-weight:bold; text-transform:uppercase; background:${req.status === 'delivered' ? 'rgba(0,230,118,0.2)' : (req.status === 'rejected' ? 'rgba(255,23,68,0.2)' : 'rgba(255,190,0,0.2)')}; color:${req.status === 'delivered' ? 'var(--success)' : (req.status === 'rejected' ? 'var(--danger)' : 'var(--accent-gold)')};">${req.status}</span>
        </div>
      </div>
    `).join('') : '<p style="font-size:12px; color:var(--text-dim); text-align:center; padding:30px;">No diamond requests yet.</p>';
  } else {
    const { data } = await sbClient.from('diamond_requests').select('game_name, diamonds, updated_at, delivery_screenshot_url').eq('status', 'delivered').order('updated_at', { ascending: false }).limit(30);
    const list = data || [];
    contentHtml = list.length ? list.map(item => `
      <div class="tx-item" style="border-left: 3px solid var(--success);">
        <div class="tx-info">
          <h4 style="color:var(--accent-cyan);">${escapeHTML(item.game_name)}</h4>
          <span>Delivered +${item.diamonds} Diamonds 💎<br>${new Date(item.updated_at).toLocaleString()}</span>
        </div>
        <div>
          ${item.delivery_screenshot_url ? `<button type="button" onclick="window.openDeliveryProofViewer('${escapeHTML(item.delivery_screenshot_url)}', '${escapeHTML(item.game_name)} • +${item.diamonds} 💎')" class="btn btn-secondary btn-sm" style="font-size:10px; padding:4px 8px; color:var(--accent-cyan);">View Proof</button>` : '<span style="font-size:10px; color:var(--text-dim);">Delivered</span>'}
        </div>
      </div>
    `).join('') : '<p style="font-size:12px; color:var(--text-dim); text-align:center; padding:30px;">No public deliveries yet.</p>';
  }

  document.getElementById('app-view').innerHTML = `
    <div class="view-container">
      <div class="section-title"><span><i class="fa-solid fa-clock-rotate-left text-gold"></i> ${titleText}</span></div>
      <div style="margin-top:10px;">${contentHtml}</div>
    </div>
  `;
}

export async function requestDiamondPurchase(packageId) {
  if (!state.currentUser) return;

  if (!state.currentProfile || !state.currentProfile.free_fire_uid || !state.currentProfile.free_fire_name) {
    Toast.show("Please update your Free Fire UID and Game Name in your profile before purchasing.", "error");
    window.Router.navigate('profile');
    return;
  }

  if (!confirm("Are you sure you want to purchase diamonds using your wallet coins?")) return;

  Loader.show("Processing diamond request securely...");
  const { data, error } = await sbClient.rpc('request_free_fire_diamonds', {
    p_package_id: packageId
  });
  Loader.hide();

  if (error) {
    Toast.show(error.message, "error");
  } else if (data && data.success) {
    const slipPayload = {
      requestId: data.request_id || data.id || 'N/A',
      uid: data.uid || state.currentProfile.free_fire_uid,
      ign: data.ign || state.currentProfile.free_fire_name,
      username: data.username || state.currentProfile.username || state.currentProfile.free_fire_name,
      email: state.currentUser.email || 'N/A',
      userId: state.currentUser.id || 'N/A',
      packageId,
      diamonds: data.diamonds,
      coins: data.coins,
      status: data.status || 'pending',
      createdAt: data.created_at ? new Date(data.created_at).toLocaleString() : new Date().toLocaleString()
    };

    try {
      const ntfyTopic = 'stuntff_notifications';
      const ntfyMessage = `💎 *NEW DIAMOND BUY REQUEST* 💎\n` +
                          `👤 Username: ${slipPayload.username}\n` +
                          `🆔 Free Fire UID: ${slipPayload.uid}\n` +
                          `🎮 Game Name: ${slipPayload.ign}\n` +
                          `💎 Diamonds: ${slipPayload.diamonds}\n` +
                          `🪙 Coins Used: ${slipPayload.coins}\n` +
                          `⏳ Status: ${String(slipPayload.status).toUpperCase()}\n` +
                          `🔢 Request ID: #${slipPayload.requestId}`;

      await fetch(`https://ntfy.sh/${ntfyTopic}`, {
        method: 'POST',
        body: ntfyMessage
      });
    } catch (notifErr) {
      console.error("Ntfy notification error:", notifErr);
    }

    Sound.playBrandName();
    Toast.show("Order lag geya he. Status check karne ke liye History mein dekhein.", "success");
    await syncAuthAndProfile();
    renderDiamondsShop();
    openDiamondOrderSlip(slipPayload);
  } else {
    Toast.show(data.message || "Failed to process request.", "error");
  }
}
