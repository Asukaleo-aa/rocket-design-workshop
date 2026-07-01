/**
 * 入口文件
 * 初始化 Store，依次初始化所有模块
 * 负责导航交互、滚动监听、全局事件管理
 */
(function() {
  'use strict';

  // 等待 DOM 加载完成
  document.addEventListener('DOMContentLoaded', function() {

    // 1. 创建全局状态
    var store = new Store();

    // 暴露到全局以便调试
    window.RocketDesignStore = store;

    // 2. 依次初始化各模块（带错误防护，单个模块失败不影响其他模块）
    var moduleInits = [
      { name: '模块一（构型定义）', obj: window.Module1Config },
      { name: '模块二（发动机）', obj: window.Module2Engine },
      { name: '模块三（上升段）', obj: window.Module3Ascent },
      { name: '模块四（回收段）', obj: window.Module4Recovery },
      { name: '模块五（故障冗余）', obj: window.Module5Fault }
    ];

    moduleInits.forEach(function(m) {
      try {
        if (m.obj && typeof m.obj.init === 'function') {
          m.obj.init(store);
        } else {
          console.warn('[火箭设计工坊] ' + m.name + ' 未找到或缺少 init 方法');
        }
      } catch (e) {
        console.error('[火箭设计工坊] ' + m.name + ' 初始化失败:', e);
      }
    });

    // 3. 触发一次初始计算（所有输入就绪后，通知一次全局更新）
    // 各模块会在 init 时读取初始 state 并做首次渲染
    // 这里延迟触发一次，确保所有订阅都已建立
    setTimeout(function() {
      // 通过设置一个相同的值来触发通知
      var stages = store.get('rocket.stages');
      store.set('rocket.stages', stages);
    }, 100);

    // 4. 导航交互
    initNavigation();

    // 5. 全局图表自适应（监听容器尺寸变化）
    initChartResizeObserver();

    console.log('[火箭设计工坊] 初始化完成');
  });

  // ===== 导航交互 =====
  function initNavigation() {
    var topbar = document.querySelector('.topbar');
    var nav = document.getElementById('topNav');
    var menuBtn = document.getElementById('menuBtn');
    var navLinks = document.querySelectorAll('.topbar-nav a');
    var sections = document.querySelectorAll('.module-section');

    // 获取导航栏高度（用于滚动偏移）
    function getNavHeight() {
      return topbar ? topbar.offsetHeight : 60;
    }

    // 平滑滚动导航
    navLinks.forEach(function(link) {
      link.addEventListener('click', function(e) {
        var href = this.getAttribute('href');
        if (href && href.startsWith('#')) {
          e.preventDefault();
          var target = document.querySelector(href);
          if (target) {
            var navHeight = getNavHeight();
            var top = target.offsetTop - navHeight - 10;
            window.scrollTo({ top: top, behavior: 'smooth' });
          }
          // 移动端：点击后关闭菜单
          if (nav && nav.classList.contains('open')) {
            nav.classList.remove('open');
            if (menuBtn) menuBtn.classList.remove('open');
          }
        }
      });
    });

    // Hero CTA 按钮
    var heroCta = document.querySelector('.hero-cta');
    if (heroCta) {
      heroCta.addEventListener('click', function(e) {
        var href = this.getAttribute('href');
        if (href && href.startsWith('#')) {
          e.preventDefault();
          var target = document.querySelector(href);
          if (target) {
            var navHeight = getNavHeight();
            var top = target.offsetTop - navHeight - 10;
            window.scrollTo({ top: top, behavior: 'smooth' });
          }
        }
      });
    }

    // 移动端菜单切换
    if (menuBtn && nav) {
      menuBtn.addEventListener('click', function() {
        nav.classList.toggle('open');
        menuBtn.classList.toggle('open');
      });

      // 点击页面其他地方关闭菜单
      document.addEventListener('click', function(e) {
        if (!nav.contains(e.target) && !menuBtn.contains(e.target)) {
          if (nav.classList.contains('open')) {
            nav.classList.remove('open');
            menuBtn.classList.remove('open');
          }
        }
      });
    }

    // 滚动监听：导航栏阴影 + 滚动高亮（使用 IntersectionObserver 优化性能）
    var scrollTimer = null;
    var lastActiveLink = null;

    function onScroll() {
      // 导航栏滚动阴影
      if (topbar) {
        if (window.scrollY > 10) {
          topbar.classList.add('scrolled');
        } else {
          topbar.classList.remove('scrolled');
        }
      }

      // 滚动高亮（防抖处理）
      if (scrollTimer) return;
      scrollTimer = setTimeout(function() {
        scrollTimer = null;
        updateActiveNav();
      }, 80);
    }

    function updateActiveNav() {
      var scrollPos = window.scrollY + getNavHeight() + 50;
      var currentSection = null;

      // 从后往前找，找到第一个在视口上方的 section
      for (var i = sections.length - 1; i >= 0; i--) {
        var section = sections[i];
        if (section.offsetTop <= scrollPos) {
          currentSection = section;
          break;
        }
      }

      if (currentSection) {
        var sectionId = currentSection.getAttribute('id');
        navLinks.forEach(function(link) {
          var href = link.getAttribute('href');
          if (href === '#' + sectionId) {
            if (lastActiveLink !== link) {
              navLinks.forEach(function(l) { l.classList.remove('active'); });
              link.classList.add('active');
              lastActiveLink = link;
            }
          }
        });
      } else {
        // 在页面顶部，清除所有 active
        navLinks.forEach(function(l) { l.classList.remove('active'); });
        lastActiveLink = null;
      }
    }

    // 使用 passive 监听器提升滚动性能
    window.addEventListener('scroll', onScroll, { passive: true });

    // 初始调用一次
    onScroll();
  }

  // ===== 图表自适应优化 =====
  function initChartResizeObserver() {
    // 为所有图表容器添加 ResizeObserver，确保容器变化时图表自适应
    if (typeof ResizeObserver === 'undefined') return;

    var chartContainers = document.querySelectorAll('.chart-container, .compare-chart');
    var resizeTimer = null;

    var observer = new ResizeObserver(function(entries) {
      // 防抖：统一触发一次 resize 事件让各模块自己处理
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function() {
        resizeTimer = null;
        // 触发自定义事件，各模块可监听
        window.dispatchEvent(new Event('chart-resize'));
      }, 100);
    });

    chartContainers.forEach(function(container) {
      observer.observe(container);
    });
  }

})();
