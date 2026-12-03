import { WebSocketService } from './websocket.js';
import { ProtectionOverlay } from './protection_overlay.js';


export class App {
  constructor() {
    this.webSocketService = new WebSocketService();
    this.protectionOverlay = new ProtectionOverlay();
    this.isAuthenticated = false;
    this.cardId = null;
    this.currentView = 'order-types';
    this.selectedOrderType = null;
    this.selectedOrder = null;
    this.selectedArticle = null;
    this.options = null;
    this.selectedOptionIndex = null;
    this.selectedKids = new Set();
    this.pendingCancelSessionId = null;
    this.messageTimer = null;
    this.elements = {
      backButton: document.getElementById('backButton'),
      breadcrumb: document.getElementById('breadcrumb'),
      connectionIndicator: document.getElementById('connectionIndicator'),
      scannerStatus: document.getElementById('scannerStatus'),
      userStatus: document.getElementById('userStatus'),
      contentArea: document.getElementById('contentArea'),
      messageBox: document.getElementById('messageBox'),
      cancelSessionModal: document.getElementById('cancelSessionModal'),
      dismissCancelSession: document.getElementById('dismissCancelSession'),
      confirmCancelSession: document.getElementById('confirmCancelSession'),
    };
  }

  init() {
    this.protectionOverlay.init();
    this.webSocketService.onConnectionChange(this.handleConnectionChange.bind(this));
    this.webSocketService.onScannerStatusChange(this.handleScannerStatusChange.bind(this));
    this.webSocketService.onAuthStatusChange(this.handleAuthStatusChange.bind(this));
    this.webSocketService.onTerminalDataChange(this.handleTerminalDataChange.bind(this));
    this.elements.backButton.addEventListener('click', () => this.goBack());
    this.elements.dismissCancelSession.addEventListener('click', () => this.closeCancelSessionModal());
    this.elements.confirmCancelSession.addEventListener('click', () => {
      const sessionId = this.pendingCancelSessionId;
      this.closeCancelSessionModal();
      if (sessionId) this.cancelSession(sessionId);
    });
    this.elements.cancelSessionModal.addEventListener('click', (event) => {
      if (event.target === this.elements.cancelSessionModal) {
        this.closeCancelSessionModal();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.closeCancelSessionModal();
    });
  }

  async request(endpoint, options = {}) {
    const response = await fetch(endpoint, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    let body;
    try {
      body = await response.json();
    } catch (_) {
      body = { status: '0', message: 'Servera atbilde nav nolasāma' };
    }
    if (!response.ok) {
      throw new Error(body.message || 'Neizdevās sazināties ar serveri');
    }
    return body;
  }

  async restoreWorkflow() {
    if (!this.isAuthenticated) return;
    this.showLoading('Pārbauda jau aktīvu izņemšanu…');
    try {
      const state = await this.request('/api/workflow');
      if (state.session) {
        this.renderSession(state.session);
      } else {
        this.renderOrderTypes();
      }
    } catch (error) {
      this.renderError(error.message, () => this.restoreWorkflow());
    }
  }

  renderOrderTypes() {
    if (!this.isAuthenticated) return;
    this.currentView = 'order-types';
    this.selectedOrderType = null;
    this.selectedOrder = null;
    this.selectedArticle = null;
    this.options = null;
    this.selectedOptionIndex = null;
    this.selectedKids.clear();
    this.updateHeader('Izvēlieties MBK vai KPA', false);
    this.elements.contentArea.innerHTML = `
      <section class="view-section">
        <div class="section-heading">
          <div>
            <p class="eyebrow">Darba uzdevuma tips</p>
            <h2>Ko vēlaties apstrādāt?</h2>
          </div>
          <button id="openDocumentation" class="secondary-button" type="button">Dokumentācija</button>
        </div>
        <div class="choice-grid">
          <button class="choice-card order-type-card" type="button" data-type="MBK">
            <span class="choice-type">MBK</span>
            <strong>MBK saraksts</strong>
          </button>
          <button class="choice-card order-type-card" type="button" data-type="KPA">
            <span class="choice-type">KPA</span>
            <strong>KPA saraksts</strong>
          </button>
        </div>
      </section>
    `;
    this.elements.contentArea.querySelector('#openDocumentation')
      .addEventListener('click', () => this.renderDocumentation());
    this.elements.contentArea.querySelectorAll('.order-type-card').forEach((button) => {
      button.addEventListener('click', () => this.loadOrders(button.dataset.type));
    });
  }

  renderDocumentation() {
    if (!this.isAuthenticated) return;
    this.currentView = 'documentation';
    this.updateHeader('Dokumentācija', true);
    this.elements.contentArea.innerHTML = `
      <iframe class="documentation-frame" src="/dokumentacija.pdf"
              title="Furnitūras izņemšanas stacijas dokumentācija"></iframe>
    `;
  }

  async loadOrders(orderType) {
    if (!this.isAuthenticated) return;
    this.currentView = 'orders';
    this.selectedOrderType = orderType;
    this.selectedOrder = null;
    this.selectedArticle = null;
    this.options = null;
    this.selectedOptionIndex = null;
    this.selectedKids.clear();
    this.showLoading(`Ielādē ${orderType}…`);
    try {
      const response = await this.request(
        `/api/orders?order_type=${encodeURIComponent(orderType)}`,
      );
      if (response.active_session) {
        this.renderSession(response.active_session);
        return;
      }
      this.renderOrders(response.data || []);
    } catch (error) {
      this.renderError(error.message, () => this.loadOrders(orderType));
    }
  }

  renderOrders(orders) {
    this.currentView = 'orders';
    this.updateHeader(`Izvēlieties ${this.selectedOrderType}`, true);
    const cards = orders.map((order) => `
      <button class="choice-card order-card" type="button"
              data-type="${this.escapeHtml(order.order_type)}"
              data-number="${this.escapeHtml(order.order_number)}">
        <span class="choice-type">${this.escapeHtml(order.order_type)}</span>
        <strong>${this.escapeHtml(order.order_number)}</strong>
      </button>
    `).join('');
    this.elements.contentArea.innerHTML = `
      <section class="view-section">
        <div class="section-heading">
          <div>
            <p class="eyebrow">1. solis</p>
            <h2>Darba uzdevums</h2>
          </div>
        </div>
        <input id="searchInput" class="search-input order-search-input" type="search"
               placeholder="Meklēt ${this.selectedOrderType}">
        <div id="choiceGrid" class="choice-grid">
          ${cards || '<p class="empty-state">Pašlaik nav izņemšanai pieejamu komplektu.</p>'}
        </div>
      </section>
    `;
    this.elements.contentArea.querySelectorAll('.order-card').forEach((button) => {
      button.addEventListener('click', () => this.selectOrder({
        order_type: button.dataset.type,
        order_number: button.dataset.number,
      }));
    });
    this.bindSearch();
  }

  async selectOrder(order, returnToOrderTypesIfEmpty = false) {
    if (!this.isAuthenticated) return;
    this.selectedOrderType = order.order_type;
    this.selectedOrder = order;
    this.selectedArticle = null;
    this.showLoading('Ielādē artikulus…');
    try {
      const response = await this.request('/api/articles', {
        method: 'POST',
        body: JSON.stringify(order),
      });
      const articles = response.data || [];
      if (returnToOrderTypesIfEmpty && articles.length === 0) {
        this.renderOrderTypes();
        return;
      }
      this.renderArticles(articles);
    } catch (error) {
      this.renderError(error.message, () => this.selectOrder(order, returnToOrderTypesIfEmpty));
    }
  }

  renderArticles(articles) {
    this.currentView = 'articles';
    this.updateHeader(
      `${this.selectedOrder.order_type} ${this.selectedOrder.order_number} · izvēlieties artikulu`,
      true,
    );
    const cards = articles.map((article) => `
      <button class="choice-card article-card" type="button"
              data-article="${this.escapeHtml(article.article)}">
        <strong>${this.escapeHtml(article.article)}</strong>
        <span>Pieprasīti: ${article.requested_count}</span>
        <span>Izņemti: ${article.extracted_count}</span>
        <span class="remaining">Atlikuši: ${article.remaining_count}</span>
      </button>
    `).join('');
    this.elements.contentArea.innerHTML = `
      <section class="view-section">
        <div class="section-heading">
          <div><p class="eyebrow">2. solis</p><h2>Artikuls</h2></div>
          <input id="searchInput" class="search-input" type="search" placeholder="Meklēt artikulu">
        </div>
        <div id="choiceGrid" class="choice-grid">
          ${cards || '<p class="empty-state">Šim uzdevumam nav izņemšanai pieejamu artikulu.</p>'}
        </div>
      </section>
    `;
    this.elements.contentArea.querySelectorAll('.article-card').forEach((button) => {
      button.addEventListener('click', () => this.selectArticle(button.dataset.article));
    });
    this.bindSearch();
  }

  async selectArticle(article) {
    this.selectedArticle = article;
    this.selectedOptionIndex = null;
    this.selectedKids.clear();
    this.showLoading('Aprēķina pieejamos komplektus…');
    try {
      const response = await this.request('/api/options', {
        method: 'POST',
        body: JSON.stringify({ ...this.selectedOrder, article }),
      });
      this.options = response.data;
      this.renderOptions();
    } catch (error) {
      this.renderError(error.message, () => this.selectArticle(article));
    }
  }

  renderOptions() {
    this.currentView = 'options';
    this.updateHeader(
      `${this.selectedOrder.order_number} · ${this.selectedArticle}`,
      true,
    );
    const selectedCount = this.getSelectedCount();
    const maxOptionIndex = this.getMaxOptionIndex();
    const maxCount = maxOptionIndex === null
      ? 0
      : this.options.options[maxOptionIndex].kit_count;
    const options = this.options.options.map((option, optionIndex) => {
      const selected = this.selectedOptionIndex === optionIndex;
      const locations = option.kids
        .map((kid) => `${kid.cabinet}:${kid.shelf}`)
        .join(', ');
      return `
        <button class="kit-option ${selected ? 'selected' : ''}" type="button"
                data-option-index="${optionIndex}">
          <span class="kit-number">${option.kit_count}</span>
          <span class="kit-label">komplekti</span>
          <span class="kid-label">${option.kids.length} KID</span>
          <span class="location-label">${this.escapeHtml(locations)}</span>
        </button>
      `;
    }).join('');
    this.elements.contentArea.innerHTML = `
      <section class="view-section options-view">
        <div class="section-heading">
          <div><p class="eyebrow">3. solis</p><h2>Cik komplektus izņemt?</h2></div>
        </div>
        <div class="summary-strip">
          <div><span>Pieprasīti</span><strong>${this.options.requested_count}</strong></div>
          <div><span>Jau izņemti</span><strong>${this.options.extracted_count}</strong></div>
          <div><span>Vēl nepieciešami</span><strong>${this.options.remaining_count}</strong></div>
          <div class="selected-summary"><span>Izvēlēti</span><strong>${selectedCount}</strong></div>
        </div>
        <p class="selection-help">Izvēlieties komplektu skaitu. Katra opcija automātiski iekļauj visus tai nepieciešamos KID.</p>
        <div class="kit-grid">${options || '<p class="empty-state">Nav pieejamas pilnu komplektu KID kombinācijas.</p>'}</div>
        <div class="selection-actions">
          <button id="takeAll" class="secondary-button confirm-button" type="button"
                  ${maxCount === 0 ? 'disabled' : ''}>
            Izņemt visu (${maxCount} komplekti)
          </button>
          <button id="confirmSelection" class="primary-button confirm-button" type="button"
                  ${selectedCount === 0 ? 'disabled' : ''}>
            Izņemt izvēlētos komplektus
          </button>
        </div>
      </section>
    `;
    this.elements.contentArea.querySelectorAll('.kit-option').forEach((button) => {
      button.addEventListener('click', () => this.selectOption(Number(button.dataset.optionIndex)));
    });
    document.getElementById('takeAll').addEventListener('click', () => this.startMaxSession());
    document.getElementById('confirmSelection').addEventListener('click', () => this.startSession());
  }

  selectOption(optionIndex) {
    const option = this.options?.options?.[optionIndex];
    if (!option) return;
    this.selectedOptionIndex = optionIndex;
    this.selectedKids = new Set(option.kids.map((kid) => kid.kid));
    this.renderOptions();
  }

  getSelectedCount() {
    if (this.selectedOptionIndex === null) return 0;
    return this.options?.options?.[this.selectedOptionIndex]?.kit_count || 0;
  }

  getMaxOptionIndex() {
    const options = this.options?.options || [];
    if (options.length === 0) return null;
    return options.reduce((maxIndex, option, optionIndex) => (
      option.kit_count > options[maxIndex].kit_count ? optionIndex : maxIndex
    ), 0);
  }

  startMaxSession() {
    const maxOptionIndex = this.getMaxOptionIndex();
    if (maxOptionIndex === null) return;
    const maxOption = this.options.options[maxOptionIndex];
    this.selectedOptionIndex = maxOptionIndex;
    this.selectedKids = new Set(maxOption.kids.map((kid) => kid.kid));
    this.startSession();
  }

  async startSession() {
    if (this.selectedKids.size === 0) return;
    this.showLoading('Sagatavo KID skenēšanu…');
    try {
      const response = await this.request('/api/start-session', {
        method: 'POST',
        body: JSON.stringify({
          ...this.selectedOrder,
          article: this.selectedArticle,
          selected_kids: Array.from(this.selectedKids),
        }),
      });
      if (response.status !== '1' || !response.session) {
        throw new Error(response.message || 'Sesiju neizdevās sākt');
      }
      this.showMessage(response.message, 'info');
      this.renderSession(response.session);
    } catch (error) {
      this.renderError(error.message, () => this.selectArticle(this.selectedArticle));
    }
  }

  formatKidLocation(kid) {
    const cabinet = String(kid?.cabinet || '').trim();
    const shelf = String(kid?.shelf || '').trim();
    return [cabinet, shelf].filter(Boolean).join(':') || 'Atrašanās vieta nav norādīta';
  }

  parseShelfName(name) {
    const match = /^([A-Z])(\d+)(?:-(\d+))?$/i.exec(String(name || '').trim());
    if (!match) return null;
    return {
      column: match[1].toUpperCase().charCodeAt(0) - 64,
      row: Number(match[2]),
      section: Number(match[3] || 1),
    };
  }

  renderCabinetMaps(session) {
    const layouts = Array.isArray(session.cabinet_layouts)
      ? session.cabinet_layouts
      : [];
    if (layouts.length === 0) return '';

    const kidsByLocation = new Map();
    (session.kids || []).forEach((kid) => {
      const cabinet = String(kid.cabinet || '').trim();
      const shelf = String(kid.shelf || '').trim();
      const key = `${cabinet}:${shelf}`;
      const locationKids = kidsByLocation.get(key) || [];
      locationKids.push(kid);
      kidsByLocation.set(key, locationKids);
    });

    const cards = layouts.map((layout) => {
      const cabinet = String(layout.cabinet || '').trim();
      const parsedShelves = (layout.shelves || [])
        .map((shelf) => ({ ...shelf, parsed: this.parseShelfName(shelf.name) }))
        .filter((shelf) => shelf.parsed);
      const columns = layout.columns;
      const rows = layout.rows;
      if (columns <= 0 || rows <= 0) return '';

      const shelvesByCell = new Map();
      parsedShelves.forEach((shelf) => {
        const cellKey = `${shelf.parsed.column}:${shelf.parsed.row}`;
        const cellShelves = shelvesByCell.get(cellKey) || [];
        cellShelves.push(shelf);
        cellShelves.sort((left, right) => left.parsed.section - right.parsed.section);
        shelvesByCell.set(cellKey, cellShelves);
      });

      const cells = [];
      for (let row = 1; row <= rows; row += 1) {
        for (let column = 1; column <= columns; column += 1) {
          const shelves = shelvesByCell.get(`${column}:${row}`) || [];
          if (shelves.length === 0) {
            cells.push('<div class="cabinet-cell cabinet-cell-empty"></div>');
            continue;
          }

          const shelfItems = shelves.map((shelf) => {
            const name = String(shelf.name || '').trim();
            const locationKids = kidsByLocation.get(`${cabinet}:${name}`) || [];
            const isTarget = locationKids.length > 0;
            const isScanned = isTarget && locationKids.every((kid) => kid.scanned);
            const statusClass = isScanned
              ? ' scanned-location'
              : (isTarget ? ' target-location' : '');
            const kidLabels = locationKids
              .map((kid) => `KID ${this.escapeHtml(kid.kid)}`)
              .join(', ');
            const width = Math.max(Number(shelf.width) || 1, 1);
            const fullAddress = `${cabinet}:${name}`;

            return `
              <div class="cabinet-shelf${statusClass}"
                   style="flex: ${width} 1 0"
                   title="${this.escapeHtml(fullAddress)}">
                <strong>${this.escapeHtml(name)}</strong>
                ${kidLabels ? `<span>${kidLabels}</span>` : ''}
                ${isScanned ? '<span class="shelf-status">Noskenēts</span>' : ''}
              </div>
            `;
          }).join('');
          cells.push(`<div class="cabinet-cell">${shelfItems}</div>`);
        }
      }

      const addresses = [...new Set(
        (session.kids || [])
          .filter((kid) => String(kid.cabinet || '').trim() === cabinet)
          .map((kid) => this.formatKidLocation(kid)),
      )];

      return `
        <article class="cabinet-map-card">
          <div class="cabinet-map-header">
            <div>
              <span>Skapis</span>
              <h3>${this.escapeHtml(cabinet)}</h3>
            </div>
            <p><span>Adreses:</span> ${addresses.map((address) => this.escapeHtml(address)).join(', ')}</p>
          </div>
          <div class="cabinet-map-scroll">
            <div class="cabinet-map-grid"
                 style="grid-template-columns: repeat(${columns}, minmax(var(--cabinet-cell-min-width), 1fr))">
              ${cells.join('')}
            </div>
          </div>
        </article>
      `;
    }).filter(Boolean).join('');

    if (!cards) return '';
    return `
      <section class="cabinet-maps">
        <div class="cabinet-maps-heading">
          <h3>Konteineru atrašanās vietas</h3>
          <div class="cabinet-map-legend">
            <span><i class="legend-target"></i>Jāpaņem</span>
            <span><i class="legend-scanned"></i>Noskenēts</span>
          </div>
        </div>
        ${cards}
      </section>
    `;
  }

  renderSession(session) {
    if (session.status === 'COMPLETED') {
      this.renderComplete(session);
      return;
    }
    this.currentView = 'scanning';
    this.updateHeader(`${session.order_number} · ${session.article}`, false);
    const cabinetMaps = this.renderCabinetMaps(session);
    const rows = session.kids.map((kid) => `
      <li class="scan-item ${kid.scanned ? 'scanned' : ''}">
        <span class="scan-check">${kid.scanned ? '✓' : '○'}</span>
        <div>
          <strong>KID ${kid.kid}</strong>
          <span>Adrese: ${this.escapeHtml(this.formatKidLocation(kid))}</span>
        </div>
        <span class="scan-count">obligāts</span>
      </li>
    `).join('');
    this.elements.contentArea.innerHTML = `
      <section class="view-section scan-view">
        <p class="eyebrow">4. solis</p>
        <h2>Paņemiet konteinerus un skenējiet KID</h2>
        <div class="scan-progress">
          <strong>${session.kids.length - session.remaining_kids.length}/${session.kids.length}</strong>
          <span>KID noskenēti</span>
        </div>
        <ul class="scan-list">${rows}</ul>
        ${cabinetMaps}
        <button id="cancelSession" class="danger-button" type="button">Atcelt izņemšanu</button>
      </section>
    `;
    document.getElementById('cancelSession').addEventListener('click', () => {
      this.openCancelSessionModal(session.session_id);
    });
  }

  renderComplete(session) {
    this.currentView = 'complete';
    this.updateHeader(`${session.order_number} · ${session.article}`, false);
    const headline = session.order_complete
      ? 'Visa nepieciešamā furnitūra ir izņemta'
      : 'Visi izvēlētie komplekti ir izņemti';
    this.elements.contentArea.innerHTML = `
      <section class="complete-view">
        <div class="success-icon">✓</div>
        <p class="eyebrow">Process pabeigts</p>
        <h2>${headline}</h2>
        <p>Šajā reizē noskenēti ${session.scanned_count} komplekti.</p>
        <button id="newProcess" class="primary-button" type="button">Jauna izņemšana</button>
      </section>
    `;
    document.getElementById('newProcess').addEventListener('click', () => this.selectOrder({
      order_type: session.order_type,
      order_number: session.order_number,
    }, true));
  }

  openCancelSessionModal(sessionId) {
    this.pendingCancelSessionId = sessionId;
    this.elements.cancelSessionModal.classList.remove('hidden');
  }

  closeCancelSessionModal() {
    this.pendingCancelSessionId = null;
    this.elements.cancelSessionModal.classList.add('hidden');
  }

  async cancelSession(sessionId) {
    try {
      const response = await this.request('/api/cancel-session', {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (response.status !== '1') throw new Error(response.message);
      this.showMessage(response.message, 'info');
      this.renderOrderTypes();
    } catch (error) {
      this.showMessage(error.message, 'error');
    }
  }

  handleConnectionChange(isConnected) {
    this.elements.connectionIndicator.textContent = isConnected ? '● Stacija darbojas' : '● Stacija nedarbojas';
    this.elements.connectionIndicator.className = `indicator ${isConnected ? 'connected' : 'disconnected'}`;
  }

  handleScannerStatusChange(status) {
    this.elements.scannerStatus.textContent = `Skeneris: ${status.message.toLowerCase()}`;
    this.elements.scannerStatus.className = `indicator ${status.status === 1 ? 'scanner-connected' : 'scanner-waiting'}`;
  }

  handleAuthStatusChange(status) {
    const wasAuthenticated = this.isAuthenticated;
    const previousCardId = this.cardId;
    this.isAuthenticated = Boolean(status?.status);
    this.cardId = this.isAuthenticated ? status.code : null;
    this.protectionOverlay.handleStatusUpdate(status);

    this.elements.userStatus.textContent = this.isAuthenticated
      ? `Darbinieks: ${status.username || 'autorizēts'}`
      : 'Darbinieks: nav autorizēts';
    this.elements.userStatus.className = `indicator ${this.isAuthenticated ? 'authorized' : 'unauthorized'}`;

    if (!this.isAuthenticated) {
      this.closeCancelSessionModal();
      this.currentView = 'locked';
      this.selectedOrderType = null;
      this.selectedOrder = null;
      this.selectedArticle = null;
      this.options = null;
      this.selectedOptionIndex = null;
      this.selectedKids.clear();
      return;
    }

    if (!wasAuthenticated || previousCardId !== this.cardId) {
      this.restoreWorkflow();
    }
  }

  handleTerminalDataChange(data) {
    if (!data || (!data.message && !data.session)) return;
    if (data.message) {
      this.showMessage(data.message, data.message_type === 'ERROR' ? 'error' : 'success');
    }
    if (data.session) this.renderSession(data.session);
  }

  goBack() {
    if (this.currentView === 'orders' || this.currentView === 'documentation') {
      this.renderOrderTypes();
    } else if (this.currentView === 'articles') {
      this.loadOrders(this.selectedOrderType);
    } else if (this.currentView === 'options') {
      this.selectOrder(this.selectedOrder);
    }
  }

  bindSearch() {
    const search = document.getElementById('searchInput');
    if (!search) return;
    search.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();
      document.querySelectorAll('#choiceGrid .choice-card').forEach((card) => {
        card.classList.toggle('hidden', !card.textContent.toLowerCase().includes(query));
      });
    });
  }

  updateHeader(text, showBack) {
    this.elements.breadcrumb.textContent = text;
    this.elements.backButton.classList.toggle('hidden', !showBack);
  }

  showLoading(message) {
    this.elements.contentArea.innerHTML = `<div class="loading-card"><span class="spinner"></span>${this.escapeHtml(message)}</div>`;
  }

  renderError(message, retry) {
    this.updateHeader('Radās kļūda', false);
    this.elements.contentArea.innerHTML = `
      <section class="error-view"><h2>${this.escapeHtml(message)}</h2><button class="primary-button" id="retryButton">Mēģināt vēlreiz</button></section>
    `;
    document.getElementById('retryButton').addEventListener('click', retry);
  }

  showMessage(message, type) {
    clearTimeout(this.messageTimer);
    this.elements.messageBox.textContent = message;
    this.elements.messageBox.className = `message-box ${type}`;
    this.messageTimer = setTimeout(() => this.elements.messageBox.classList.add('hidden'), 6000);
  }

  escapeHtml(value) {
    const element = document.createElement('div');
    element.textContent = String(value ?? '');
    return element.innerHTML;
  }

  destroy() {
    this.webSocketService.disconnect();
    this.protectionOverlay.destroy();
  }
}
