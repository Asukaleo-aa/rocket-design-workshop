/**
 * 模块四：回收段演示
 * 一级分离后完成惯性上升、再入燃烧、大气减速、着陆燃烧、垂直着陆的完整回收过程
 * 包含 SVG 动画演示和高度/速度曲线图表
 */
(function(global) {
  'use strict';

  // ===== 工具函数 =====

  function debounce(fn, delay) {
    var timer = null;
    return function() {
      var args = arguments;
      var self = this;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function() {
        fn.apply(self, args);
      }, delay);
    };
  }

  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var key in attrs) {
      if (attrs.hasOwnProperty(key)) {
        el.setAttribute(key, attrs[key]);
      }
    }
    return el;
  }

  // ===== 模块主体 =====

  var Module4Recovery = {
    init: function(store) {
      var self = this;
      this.store = store;
      this.chart = null;

      // 回收参数（从滑块读取）
      this.reentryAltitude = 70;      // km
      this.landingAltitude = 1500;    // m（默认1500m，自杀式制导会自动选择最优点火高度）
      this.landingAccuracy = 10;      // m

      // SVG 动画相关
      this.svg = null;
      this.rocketGroup = null;
      this.flameGroup = null;
      this.groundLine = null;
      this.altScale = null;
      this.animationId = null;
      this.animationPlaying = false;
      this.animStartTime = 0;
      this.animDuration = 8000; // 动画总时长 ms
      this.animProgress = 0;    // 0-1

      // 缓存 DOM 元素 —— 滑块
      this.$reentryAlt = document.getElementById('reentryAlt');
      this.$reentryAltVal = document.getElementById('reentryAltVal');
      this.$landingAlt = document.getElementById('landingAlt');
      this.$landingAltVal = document.getElementById('landingAltVal');
      this.$landingAcc = document.getElementById('landingAcc');
      this.$landingAccVal = document.getElementById('landingAccVal');

      // 缓存 DOM 元素 —— 初始条件面板
      this.$recInitAlt = document.getElementById('recInitAlt');
      this.$recInitVel = document.getElementById('recInitVel');
      this.$recApogee = document.getElementById('recApogee');
      this.$recPropTotal = document.getElementById('recPropTotal');

      // 缓存 DOM 元素 —— 结果面板
      this.$recTime = document.getElementById('recTime');
      this.$recMaxG = document.getElementById('recMaxG');
      this.$recMaxVel = document.getElementById('recMaxVel');
      this.$recPropLeft = document.getElementById('recPropLeft');
      this.$recTouchdownVel = document.getElementById('recTouchdownVel');
      this.$recStatus = document.getElementById('recStatus');

      // 动画控制
      this.$playBtn = document.getElementById('recPlayBtn');
      this.$phaseBadge = document.getElementById('recPhaseBadge');

      // 图表容器
      this.$chartDom = document.getElementById('recoveryChart');
      this.$svgDom = document.getElementById('recoverySvg');

      // 绑定滑块事件
      this._bindSliders();

      // 初始化 SVG
      this._initSvg();

      // 初始化 ECharts 图表
      this._initChart();

      // 防抖计算函数
      this._debouncedCalc = debounce(function() {
        self._calculateRecovery();
      }, 200);

      // 订阅 rocket、engine、ascent 的变化
      store.subscribeMany(['rocket', 'engine', 'ascent'], function() {
        self._debouncedCalc();
      });

      // 监听窗口 resize 和自定义 chart-resize 事件，自适应图表和SVG
      function handleResize() {
        if (self.chart) {
          self.chart.resize();
        }
      }
      window.addEventListener('resize', handleResize);
      window.addEventListener('chart-resize', handleResize);

      // 绑定播放按钮
      this._bindPlayButton();

      // 初始计算一次
      this._calculateRecovery();
    },

    // ===== 滑块绑定 =====
    _bindSliders: function() {
      var self = this;

      if (this.$reentryAlt) {
        this.$reentryAlt.addEventListener('input', function() {
          var val = parseFloat(this.value);
          self.reentryAltitude = val;
          if (self.$reentryAltVal) {
            self.$reentryAltVal.textContent = val;
          }
          self._debouncedCalc();
        });
        // 从 this 默认值初始化滑块位置和显示值
        var reentryMin = parseFloat(this.$reentryAlt.min);
        var reentryMax = parseFloat(this.$reentryAlt.max);
        var reentryVal = this.reentryAltitude;
        if (reentryVal < reentryMin) reentryVal = reentryMin;
        if (reentryVal > reentryMax) reentryVal = reentryMax;
        this.$reentryAlt.value = reentryVal;
        this.reentryAltitude = reentryVal;
        if (this.$reentryAltVal) {
          this.$reentryAltVal.textContent = reentryVal;
        }
      }

      if (this.$landingAlt) {
        this.$landingAlt.addEventListener('input', function() {
          var val = parseFloat(this.value);
          self.landingAltitude = val;
          if (self.$landingAltVal) {
            self.$landingAltVal.textContent = val;
          }
          self._debouncedCalc();
        });
        // 从 this 默认值初始化滑块位置和显示值
        var landingAltMin = parseFloat(this.$landingAlt.min);
        var landingAltMax = parseFloat(this.$landingAlt.max);
        var landingAltVal = this.landingAltitude;
        if (landingAltVal < landingAltMin) landingAltVal = landingAltMin;
        if (landingAltVal > landingAltMax) landingAltVal = landingAltMax;
        this.$landingAlt.value = landingAltVal;
        this.landingAltitude = landingAltVal;
        if (this.$landingAltVal) {
          this.$landingAltVal.textContent = landingAltVal;
        }
      }

      if (this.$landingAcc) {
        this.$landingAcc.addEventListener('input', function() {
          var val = parseFloat(this.value);
          self.landingAccuracy = val;
          if (self.$landingAccVal) {
            self.$landingAccVal.textContent = val;
          }
          self._debouncedCalc();
        });
        // 从 this 默认值初始化滑块位置和显示值
        var landingAccMin = parseFloat(this.$landingAcc.min);
        var landingAccMax = parseFloat(this.$landingAcc.max);
        var landingAccVal = this.landingAccuracy;
        if (landingAccVal < landingAccMin) landingAccVal = landingAccMin;
        if (landingAccVal > landingAccMax) landingAccVal = landingAccMax;
        this.$landingAcc.value = landingAccVal;
        this.landingAccuracy = landingAccVal;
        if (this.$landingAccVal) {
          this.$landingAccVal.textContent = landingAccVal;
        }
      }
    },

    // ===== 播放按钮绑定 =====
    _bindPlayButton: function() {
      var self = this;
      if (this.$playBtn) {
        this.$playBtn.addEventListener('click', function() {
          if (self.animationPlaying) {
            self._stopAnimation();
          } else {
            self._startAnimation();
          }
        });
      }
    },

    // ===== SVG 初始化 =====
    _initSvg: function() {
      if (!this.$svgDom) return;

      this.svg = this.$svgDom;
      this.svg.innerHTML = '';

      var accent = getCssVar('--accent') || '#ff7a2f';
      var accent2 = getCssVar('--accent2') || '#3aa3ff';
      var muted = getCssVar('--muted') || '#9aa5bf';
      var success = getCssVar('--success') || '#2dd36f';
      var warning = getCssVar('--warning') || '#ffc107';
      var rule = getCssVar('--rule') || '#1d2847';

      // defs
      var defs = svgEl('defs', {});

      // 天空渐变背景
      var skyGrad = svgEl('linearGradient', {
        id: 'skyGrad', x1: '0%', y1: '0%', x2: '0%', y2: '100%'
      });
      skyGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#0a1628' }));
      skyGrad.appendChild(svgEl('stop', { offset: '60%', 'stop-color': '#0f2847' }));
      skyGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#1a3a5c' }));
      defs.appendChild(skyGrad);

      // 箭体渐变
      var bodyGrad = svgEl('linearGradient', {
        id: 'recBodyGrad', x1: '0%', y1: '0%', x2: '100%', y2: '0%'
      });
      bodyGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#a8b4c8' }));
      bodyGrad.appendChild(svgEl('stop', { offset: '40%', 'stop-color': '#e8ecf4' }));
      bodyGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#8892a8' }));
      defs.appendChild(bodyGrad);

      // 尾焰渐变
      var flameGrad = svgEl('linearGradient', {
        id: 'recFlameGrad', x1: '0%', y1: '0%', x2: '0%', y2: '100%'
      });
      flameGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#fff3e0' }));
      flameGrad.appendChild(svgEl('stop', { offset: '40%', 'stop-color': '#ffb347' }));
      flameGrad.appendChild(svgEl('stop', { offset: '80%', 'stop-color': '#ff7a2f' }));
      flameGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#ff4d4d', 'stop-opacity': '0.3' }));
      defs.appendChild(flameGrad);

      this.svg.appendChild(defs);

      // 背景
      var bgRect = svgEl('rect', {
        x: 0, y: 0, width: 300, height: 400,
        fill: 'url(#skyGrad)', rx: 4
      });
      this.svg.appendChild(bgRect);

      // 星星装饰
      for (var i = 0; i < 20; i++) {
        var starX = Math.random() * 300;
        var starY = Math.random() * 280;
        var starR = Math.random() * 1 + 0.3;
        var star = svgEl('circle', {
          cx: starX, cy: starY, r: starR,
          fill: '#ffffff', opacity: 0.3 + Math.random() * 0.4
        });
        this.svg.appendChild(star);
      }

      // 高度刻度（右侧）
      var scaleGroup = svgEl('g', { id: 'altScale' });
      var scaleX = 280;
      var scaleTop = 20;
      var scaleBottom = 350;
      for (var s = 0; s <= 5; s++) {
        var sy = scaleTop + (scaleBottom - scaleTop) * s / 5;
        var tick = svgEl('line', {
          x1: scaleX - 4, y1: sy, x2: scaleX + 4, y2: sy,
          stroke: muted, 'stroke-width': 0.8, opacity: 0.4
        });
        scaleGroup.appendChild(tick);
      }
      var scaleLine = svgEl('line', {
        x1: scaleX, y1: scaleTop, x2: scaleX, y2: scaleBottom,
        stroke: muted, 'stroke-width': 0.8, opacity: 0.2
      });
      scaleGroup.appendChild(scaleLine);
      this.svg.appendChild(scaleGroup);
      this.altScale = { top: scaleTop, bottom: scaleBottom, x: scaleX };

      // 地面线
      var groundY = 360;
      this.groundY = groundY;
      var ground = svgEl('line', {
        x1: 10, y1: groundY, x2: 290, y2: groundY,
        stroke: success, 'stroke-width': 2, opacity: 0.6
      });
      this.svg.appendChild(ground);

      // 地面纹理（短横线）
      for (var g = 0; g < 12; g++) {
        var gx = 20 + g * 22;
        var gline = svgEl('line', {
          x1: gx, y1: groundY, x2: gx + 10, y2: groundY + 6,
          stroke: success, 'stroke-width': 1, opacity: 0.4
        });
        this.svg.appendChild(gline);
      }

      // 再入燃烧高度标记线
      this.reentryMarkLine = svgEl('line', {
        x1: 30, y1: 100, x2: 270, y2: 100,
        stroke: warning, 'stroke-width': 1, 'stroke-dasharray': '4,4',
        opacity: 0.5
      });
      this.svg.appendChild(this.reentryMarkLine);

      var reentryLabel = svgEl('text', {
        x: 35, y: 95, fill: warning, 'font-size': 9,
        'font-family': 'monospace', opacity: 0.7
      });
      reentryLabel.textContent = '再入点火高度';
      this.svg.appendChild(reentryLabel);

      // 着陆燃烧高度标记线
      this.landingMarkLine = svgEl('line', {
        x1: 30, y1: 340, x2: 270, y2: 340,
        stroke: accent2, 'stroke-width': 1, 'stroke-dasharray': '4,4',
        opacity: 0.5
      });
      this.svg.appendChild(this.landingMarkLine);

      var landingLabel = svgEl('text', {
        x: 35, y: 335, fill: accent2, 'font-size': 9,
        'font-family': 'monospace', opacity: 0.7
      });
      landingLabel.textContent = '着陆点火高度';
      this.svg.appendChild(landingLabel);

      // 火箭组
      this.rocketGroup = svgEl('g', { id: 'recRocket' });
      this.rocketGroup.setAttribute('transform', 'translate(150, 50)');

      // 一级箭体（简化的一级火箭，头朝下回收）
      // 注意：回收时火箭是尾部朝下，所以绘制时喷口在下方
      var bodyW = 20;
      var bodyH = 60;
      var halfW = bodyW / 2;

      // 箭体主体
      var body = svgEl('rect', {
        x: -halfW, y: 0, width: bodyW, height: bodyH,
        fill: 'url(#recBodyGrad)', rx: 3
      });
      this.rocketGroup.appendChild(body);

      // 顶部（一级顶部，回收时在上部）
      var nose = svgEl('polygon', {
        points: (-halfW + 2) + ',0 ' + (halfW - 2) + ',0 0,-8',
        fill: '#a8b4c8'
      });
      this.rocketGroup.appendChild(nose);

      // 栅格翼（回收时展开）
      var finSize = 8;
      var finY = bodyH * 0.7;
      var leftFin = svgEl('rect', {
        x: -halfW - finSize, y: finY, width: finSize, height: 4,
        fill: accent, opacity: 0.8, rx: 1
      });
      this.rocketGroup.appendChild(leftFin);
      var rightFin = svgEl('rect', {
        x: halfW, y: finY, width: finSize, height: 4,
        fill: accent, opacity: 0.8, rx: 1
      });
      this.rocketGroup.appendChild(rightFin);

      // 发动机喷口（底部，回收时朝下）
      var engW = 6;
      var engCount = 3;
      var engGap = 2;
      var engTotalW = engCount * engW + (engCount - 1) * engGap;
      var engStartX = -engTotalW / 2;
      for (var e = 0; e < engCount; e++) {
        var ex = engStartX + e * (engW + engGap);
        var engine = svgEl('rect', {
          x: ex, y: bodyH - 2, width: engW, height: 5,
          fill: '#3a3f4c', rx: 1
        });
        this.rocketGroup.appendChild(engine);
      }

      // 尾焰组（初始隐藏）
      this.flameGroup = svgEl('g', { id: 'recFlame', opacity: 0 });

      var flameH = 25;
      var flameW = engTotalW * 0.9;
      var flameOuter = svgEl('path', {
        d: 'M ' + (-flameW / 2) + ' ' + (bodyH + 3) +
           ' Q 0 ' + (bodyH + 3 + flameH * 0.5) +
           ' ' + (-flameW / 3) + ' ' + (bodyH + 3 + flameH) +
           ' L ' + (flameW / 3) + ' ' + (bodyH + 3 + flameH) +
           ' Q 0 ' + (bodyH + 3 + flameH * 0.5) +
           ' ' + (flameW / 2) + ' ' + (bodyH + 3) + ' Z',
        fill: 'url(#recFlameGrad)', opacity: 0.9
      });
      this.flameGroup.appendChild(flameOuter);

      var innerFlameW = flameW * 0.5;
      var innerFlameH = flameH * 0.6;
      var flameInner = svgEl('path', {
        d: 'M ' + (-innerFlameW / 2) + ' ' + (bodyH + 3) +
           ' Q 0 ' + (bodyH + 3 + innerFlameH * 0.4) +
           ' ' + (-innerFlameW / 3) + ' ' + (bodyH + 3 + innerFlameH) +
           ' L ' + (innerFlameW / 3) + ' ' + (bodyH + 3 + innerFlameH) +
           ' Q 0 ' + (bodyH + 3 + innerFlameH * 0.4) +
           ' ' + (innerFlameW / 2) + ' ' + (bodyH + 3) + ' Z',
        fill: '#fff3e0', opacity: 0.95
      });
      this.flameGroup.appendChild(flameInner);

      this.rocketGroup.appendChild(this.flameGroup);
      this.svg.appendChild(this.rocketGroup);

      // 高度显示文字
      this.altText = svgEl('text', {
        x: 10, y: 30, fill: accent2, 'font-size': 11,
        'font-family': 'monospace', 'font-weight': '700'
      });
      this.altText.textContent = '高度: -- km';
      this.svg.appendChild(this.altText);

      // 速度显示文字
      this.velText = svgEl('text', {
        x: 10, y: 48, fill: accent, 'font-size': 11,
        'font-family': 'monospace', 'font-weight': '700'
      });
      this.velText.textContent = '速度: -- m/s';
      this.svg.appendChild(this.velText);
    },

    // ===== 更新 SVG 标记线高度 =====
    _updateSvgMarkers: function(result) {
      if (!this.svg || !result) return;

      var maxAlt = Math.max(result.apogeeAltitude, result.initialAltitude) * 1.1;
      if (maxAlt < 10) maxAlt = 10;

      // 存储高度范围用于动画
      this._maxAlt = maxAlt;
      this._minAlt = 0;
      this._topY = 20;
      this._bottomY = this.groundY; // 360

      // 更新再入燃烧标记线
      var reentryY = this._altToY(this.reentryAltitude);
      if (this.reentryMarkLine) {
        this.reentryMarkLine.setAttribute('y1', reentryY);
        this.reentryMarkLine.setAttribute('y2', reentryY);
      }

      // 更新着陆燃烧标记线（着陆高度是米，转换为km）
      var landingY = this._altToY(this.landingAltitude / 1000);
      if (this.landingMarkLine) {
        this.landingMarkLine.setAttribute('y1', landingY);
        this.landingMarkLine.setAttribute('y2', landingY);
      }

      // 更新高度刻度标签
      var scaleGroup = document.getElementById('altScale');
      if (scaleGroup) {
        // 清除旧标签
        var oldLabels = scaleGroup.querySelectorAll('.alt-label');
        for (var i = 0; i < oldLabels.length; i++) {
          scaleGroup.removeChild(oldLabels[i]);
        }
        // 添加新标签
        for (var s = 0; s <= 5; s++) {
          var altVal = maxAlt * (1 - s / 5);
          var sy = this._topY + (this._bottomY - this._topY) * s / 5;
          var label = svgEl('text', {
            x: this.altScale.x - 20, y: sy + 3,
            fill: getCssVar('--muted') || '#9aa5bf',
            'font-size': 9, 'font-family': 'monospace',
            opacity: 0.6, class: 'alt-label',
            'text-anchor': 'end'
          });
          label.textContent = altVal.toFixed(0);
          scaleGroup.appendChild(label);
        }
      }
    },

    // 高度（km）转 Y 坐标
    _altToY: function(altKm) {
      var maxAlt = this._maxAlt || 100;
      var ratio = 1 - altKm / maxAlt;
      if (ratio < 0) ratio = 0;
      if (ratio > 1) ratio = 1;
      return this._topY + (this._bottomY - this._topY) * ratio;
    },

    // ===== ECharts 图表初始化 =====
    _initChart: function() {
      if (!this.$chartDom || typeof echarts === 'undefined') return;

      this.chart = echarts.init(this.$chartDom);

      var accent = getCssVar('--accent') || '#ff7a2f';
      var accent2 = getCssVar('--accent2') || '#3aa3ff';
      var ink = getCssVar('--ink') || '#f2f5fb';
      var muted = getCssVar('--muted') || '#9aa5bf';
      var rule = getCssVar('--rule') || '#1d2847';
      var success = getCssVar('--success') || '#2dd36f';
      var warning = getCssVar('--warning') || '#ffc107';
      var danger = getCssVar('--danger') || '#ff4d4d';

      var option = {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(16, 24, 46, 0.95)',
          borderColor: rule,
          borderWidth: 1,
          textStyle: {
            color: ink,
            fontSize: 12
          },
          axisPointer: {
            type: 'cross',
            lineStyle: {
              color: muted,
              type: 'dashed'
            }
          },
          formatter: function(params) {
            var t = params[0].axisValue;
            var html = '<div style="font-weight:600;margin-bottom:6px;">时间: ' + t + ' s</div>';
            params.forEach(function(p) {
              var unit = p.seriesName === '高度' ? ' km' : ' m/s';
              html += '<div style="display:flex;align-items:center;gap:6px;">';
              html += '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + p.color + ';"></span>';
              html += '<span>' + p.seriesName + ': <b>' + p.value + '</b>' + unit + '</span>';
              html += '</div>';
            });
            return html;
          }
        },
        legend: {
          data: ['高度', '速度'],
          top: 0,
          right: 10,
          textStyle: {
            color: muted,
            fontSize: 12
          },
          itemWidth: 14,
          itemHeight: 8
        },
        grid: {
          left: 50,
          right: 55,
          top: 30,
          bottom: 30
        },
        xAxis: {
          type: 'category',
          name: '时间 (s)',
          nameTextStyle: {
            color: muted,
            fontSize: 11
          },
          nameGap: 6,
          axisLine: {
            lineStyle: { color: rule }
          },
          axisLabel: {
            color: muted,
            fontSize: 11
          },
          splitLine: {
            show: false
          }
        },
        yAxis: [
          {
            type: 'value',
            name: '高度 (km)',
            nameTextStyle: {
              color: accent2,
              fontSize: 11
            },
            nameGap: 6,
            axisLine: {
              show: true,
              lineStyle: { color: accent2 }
            },
            axisLabel: {
              color: muted,
              fontSize: 11
            },
            splitLine: {
              lineStyle: {
                color: rule,
                type: 'dashed'
              }
            }
          },
          {
            type: 'value',
            name: '速度 (m/s)',
            nameTextStyle: {
              color: accent,
              fontSize: 11
            },
            nameGap: 6,
            axisLine: {
              show: true,
              lineStyle: { color: accent }
            },
            axisLabel: {
              color: muted,
              fontSize: 11
            },
            splitLine: {
              show: false
            }
          }
        ],
        series: [
          {
            name: '高度',
            type: 'line',
            yAxisIndex: 0,
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: accent2,
              width: 2
            },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(58, 163, 255, 0.15)' },
                  { offset: 1, color: 'rgba(58, 163, 255, 0.02)' }
                ]
              }
            },
            markLine: {
              silent: false,
              symbol: 'none',
              lineStyle: {
                type: 'dashed',
                width: 1
              },
              data: []
            }
          },
          {
            name: '速度',
            type: 'line',
            yAxisIndex: 1,
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: accent,
              width: 2
            },
            // 零线
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: {
                color: rule,
                type: 'solid',
                width: 1,
                opacity: 0.5
              },
              data: [
                { yAxis: 0, label: { show: false } }
              ]
            }
          }
        ]
      };

      this.chart.setOption(option);
    },

    // ===== 计算回收段 =====
    _calculateRecovery: function() {
      var store = this.store;
      var rocket = store.get('rocket');
      var engine = store.get('engine');
      var ascent = store.get('ascent');

      // 从上升段结果中获取一级分离点，如果没有则用默认值
      var staging = null;
      if (ascent && ascent.staging) {
        staging = ascent.staging;
      } else {
        staging = { altitude: 70, velocity: 2, pitch: 35, time: 0 };
      }

      // 调用物理模型计算回收段
      var result = RecoveryPhysics.calcRecovery(
        rocket,
        engine,
        staging,
        {
          reentryAltitude: this.reentryAltitude,
          landingAltitude: this.landingAltitude,
          landingAccuracy: this.landingAccuracy
        }
      );

      // 存入 store
      store.set('recovery', result);

      // 更新左侧信息面板
      this._updateInfoPanel(result, rocket);

      // 更新 SVG 标记线
      this._updateSvgMarkers(result);

      // 重置火箭到初始位置
      this._updateRocketPosition(result, 0);

      // 更新图表
      this._updateChart(result);

      // 如果正在播放动画，重置
      if (this.animationPlaying) {
        this._stopAnimation();
      }
    },

    // ===== 更新信息面板 =====
    _updateInfoPanel: function(result, rocket) {
      // 初始条件
      if (this.$recInitAlt) {
        this.$recInitAlt.textContent = result.initialAltitude.toFixed(1) + ' km';
      }
      if (this.$recInitVel) {
        this.$recInitVel.textContent = result.initialVelocity.toFixed(0) + ' m/s';
      }
      if (this.$recApogee) {
        this.$recApogee.textContent = result.apogeeAltitude.toFixed(1) + ' km';
      }
      if (this.$recPropTotal) {
        var propT = result.totalRecoveryPropellant / 1000;
        this.$recPropTotal.textContent = propT.toFixed(1) + ' t';
      }

      // 回收结果
      if (this.$recTime) {
        this.$recTime.textContent = result.totalTime.toFixed(1) + ' s';
      }
      if (this.$recMaxG) {
        this.$recMaxG.textContent = result.maxDeceleration.toFixed(2) + ' G';
      }
      if (this.$recMaxVel) {
        this.$recMaxVel.textContent = result.maxVelocity.toFixed(0) + ' m/s';
      }
      if (this.$recPropLeft) {
        var propPercent = (result.propellantFraction * 100).toFixed(1);
        this.$recPropLeft.textContent = propPercent + ' %';
      }
      if (this.$recTouchdownVel) {
        this.$recTouchdownVel.textContent = result.touchdownVelocity.toFixed(2) + ' m/s';
      }
      if (this.$recStatus) {
        this.$recStatus.textContent = result.landingStatus;
        this.$recStatus.style.color = result.landingStatusColor;
      }
    },

    // 根据时间获取当前阶段信息
    _getPhaseAtTime: function(result, time) {
      var markers = result.phaseMarkers || [];
      var phaseName = '惯性上升';
      var isThrusting = false;
      var thrustIntensity = 0;

      // 构建阶段时间线
      // 阶段顺序：惯性上升 → 最高点 → 无动力再入 → 再入燃烧点火 → 再入燃烧(30s) → 再入燃烧结束 → 大气减速 → 着陆燃烧点火 → 着陆燃烧 → 着陆
      var apogeeTime = -1;
      var reentryStartTime = -1;
      var reentryEndTime = -1;
      var landingStartTime = -1;
      var landingTime = -1;

      for (var i = 0; i < markers.length; i++) {
        var m = markers[i];
        if (m.name === '最高点') apogeeTime = m.time;
        else if (m.name === '再入燃烧点火') reentryStartTime = m.time;
        else if (m.name === '再入燃烧结束') reentryEndTime = m.time;
        else if (m.name === '着陆燃烧点火') landingStartTime = m.time;
        else if (m.name === '着陆') landingTime = m.time;
      }

      // 再入燃烧结束时间：优先使用物理模型返回的标记点；如果没有则用默认30s估算
      if (reentryEndTime < 0 && reentryStartTime >= 0) {
        var reentryDur = (typeof RecoveryPhysics !== 'undefined' && RecoveryPhysics.REENTRY_BURN_DURATION) ? RecoveryPhysics.REENTRY_BURN_DURATION : 30;
        if (landingStartTime >= 0) {
          reentryEndTime = Math.min(reentryStartTime + reentryDur, landingStartTime);
        } else {
          reentryEndTime = reentryStartTime + reentryDur;
        }
      }

      // 判断当前阶段
      if (landingTime >= 0 && time >= landingTime) {
        phaseName = '已着陆';
        isThrusting = false;
      } else if (landingStartTime >= 0 && time >= landingStartTime) {
        phaseName = '着陆燃烧';
        isThrusting = true;
        thrustIntensity = 0.85;
      } else if (reentryEndTime >= 0 && time >= reentryEndTime) {
        phaseName = '大气减速';
        isThrusting = false;
      } else if (reentryStartTime >= 0 && time >= reentryStartTime) {
        phaseName = '再入燃烧';
        isThrusting = true;
        thrustIntensity = 0.8;
      } else if (apogeeTime >= 0 && time >= apogeeTime) {
        phaseName = '无动力再入';
        isThrusting = false;
      } else {
        phaseName = '惯性上升';
        isThrusting = false;
      }

      return { name: phaseName, thrusting: isThrusting, intensity: thrustIntensity };
    },

    // ===== 更新火箭位置 =====
    _updateRocketPosition: function(result, progress) {
      if (!this.rocketGroup || !result || !result.time || result.time.length === 0) return;

      var totalTime = result.time[result.time.length - 1];
      var targetTime = progress * totalTime;

      // 找到最接近目标时间的数据点
      var idx = 0;
      for (var i = 0; i < result.time.length; i++) {
        if (result.time[i] >= targetTime) {
          idx = i;
          break;
        }
      }
      if (idx >= result.time.length) idx = result.time.length - 1;

      var alt = result.altitude[idx];
      var vel = result.velocity[idx];
      // 火箭底部（喷口）对齐到高度线，火箭组高约 65px
      var rocketBottomOffset = 65;
      var y = this._altToY(alt) - rocketBottomOffset;

      // 更新火箭位置
      this.rocketGroup.setAttribute('transform', 'translate(150, ' + y + ')');

      // 获取当前阶段信息
      var phaseInfo = this._getPhaseAtTime(result, targetTime);

      // 更新尾焰
      if (this.flameGroup) {
        if (phaseInfo.thrusting) {
          this.flameGroup.setAttribute('opacity', phaseInfo.intensity);
          // 添加轻微抖动效果
          var flicker = 0.85 + Math.random() * 0.3;
          this.flameGroup.setAttribute('transform', 'scaleY(' + flicker + ')');
        } else {
          this.flameGroup.setAttribute('opacity', 0);
        }
      }

      // 更新阶段徽章
      if (this.$phaseBadge) {
        this.$phaseBadge.textContent = phaseInfo.name;
      }

      // 更新高度和速度文字
      if (this.altText) {
        this.altText.textContent = '高度: ' + alt.toFixed(2) + ' km';
      }
      if (this.velText) {
        var velSign = vel >= 0 ? '+' : '';
        this.velText.textContent = '速度: ' + velSign + vel.toFixed(0) + ' m/s';
      }
    },

    // ===== 动画控制 =====
    _startAnimation: function() {
      var self = this;
      var result = this.store.get('recovery');
      if (!result || !result.time || result.time.length === 0) return;

      this.animationPlaying = true;
      this.animStartTime = performance.now();
      this.animProgress = 0;

      if (this.$playBtn) {
        this.$playBtn.textContent = '⏸ 暂停动画';
        this.$playBtn.classList.add('playing');
      }

      function animate(timestamp) {
        if (!self.animationPlaying) return;

        var elapsed = timestamp - self.animStartTime;
        var progress = Math.min(1, elapsed / self.animDuration);
        self.animProgress = progress;

        self._updateRocketPosition(result, progress);

        if (progress < 1) {
          self.animationId = requestAnimationFrame(animate);
        } else {
          self.animationPlaying = false;
          if (self.$playBtn) {
            self.$playBtn.textContent = '▶ 重新播放';
            self.$playBtn.classList.remove('playing');
          }
        }
      }

      this.animationId = requestAnimationFrame(animate);
    },

    _stopAnimation: function() {
      this.animationPlaying = false;
      if (this.animationId) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      }
      if (this.$playBtn) {
        this.$playBtn.textContent = '▶ 继续播放';
        this.$playBtn.classList.remove('playing');
      }
    },

    // ===== 更新图表 =====
    _updateChart: function(result) {
      if (!this.chart) return;

      var success = getCssVar('--success') || '#2dd36f';
      var accent = getCssVar('--accent') || '#ff7a2f';
      var warning = getCssVar('--warning') || '#ffc107';
      var accent2 = getCssVar('--accent2') || '#3aa3ff';
      var rule = getCssVar('--rule') || '#1d2847';

      // 构造阶段切换标记线（高度曲线上）
      // 使用 xAxis 索引确保 markLine 能正确显示
      var markLines = [];
      if (result.phaseMarkers && result.phaseMarkers.length > 0) {
        var self = this;
        result.phaseMarkers.forEach(function(marker) {
          var lineColor = accent;
          if (marker.name.indexOf('再入') >= 0) {
            lineColor = warning;
          } else if (marker.name.indexOf('着陆') >= 0 && marker.name !== '着陆燃烧点火') {
            lineColor = success;
          } else if (marker.name.indexOf('着陆燃烧') >= 0) {
            lineColor = success;
          } else if (marker.name.indexOf('最高') >= 0) {
            lineColor = accent2;
          }

          // 找到最接近的时间点索引
          var idx = self._findClosestTimeIndex(result.time, marker.time);

          markLines.push({
            name: marker.name,
            xAxis: idx,
            lineStyle: {
              color: lineColor,
              type: 'dashed',
              width: 1
            },
            label: {
              formatter: marker.name,
              color: lineColor,
              fontSize: 10,
              fontWeight: 600,
              position: 'insideEndTop'
            }
          });
        });
      }

      // 速度零线
      var zeroLine = {
        silent: true,
        symbol: 'none',
        lineStyle: {
          color: rule,
          type: 'solid',
          width: 1,
          opacity: 0.4
        },
        data: [
          { yAxis: 0, label: { show: false } }
        ]
      };

      // 使用带符号的速度数据
      var velData = result.velocity || result.velocityAbs || [];

      this.chart.setOption({
        series: [
          {
            data: result.altitude,
            markLine: { data: markLines }
          },
          {
            data: velData,
            markLine: zeroLine
          }
        ],
        xAxis: {
          data: result.time
        }
      });
    },

    // 在时间数组中找到最接近目标时间的索引
    _findClosestTimeIndex: function(timeArr, targetTime) {
      if (!timeArr || timeArr.length === 0) return 0;
      var closestIdx = 0;
      var minDiff = Math.abs(timeArr[0] - targetTime);
      for (var i = 1; i < timeArr.length; i++) {
        var diff = Math.abs(timeArr[i] - targetTime);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      return closestIdx;
    },
  };

  global.Module4Recovery = Module4Recovery;

})(window);
