/**
 * 模块五：故障注入与动力冗余验证
 * 对比无冗余策略与有冗余策略在发动机故障场景下的任务表现
 */
(function(global) {
  'use strict';

  // ===== 工具函数 =====

  /**
   * 防抖函数
   * @param {Function} fn 要执行的函数
   * @param {Number} delay 延迟毫秒数
   * @returns {Function} 防抖后的函数
   */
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

  /**
   * 从 CSS 变量中获取颜色值
   * @param {String} name 变量名，如 '--accent'
   * @returns {String} 颜色值
   */
  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // ===== 模块主体 =====

  var Module5Fault = {
    /**
     * 初始化模块
     * @param {Store} store 全局状态管理实例
     */
    init: function(store) {
      var self = this;
      this.store = store;
      this.failChart = null;
      this.successChart = null;

      // 故障参数（从滑块读取）
      this.faultTime = 40;         // s 故障发生时间（一级飞行早期，重力损失影响大）
      this.failedEngines = 3;      // 失效发动机台数
      this.thrustReduction = 0;    // 失效发动机推力剩余比例（0=完全失效）
      this.maxBoost = 1.35;        // 冗余时最大增推比例（紧急工况允许35%超推力）

      // 缓存 DOM 元素 —— 滑块与数值显示
      this.$faultTime = document.getElementById('faultTime');
      this.$faultTimeVal = document.getElementById('faultTimeVal');
      this.$faultThrust = document.getElementById('faultThrust');
      this.$faultThrustVal = document.getElementById('faultThrustVal');
      this.$faultEng = document.getElementById('faultEng');
      this.$faultEngVal = document.getElementById('faultEngVal');

      // 缓存 DOM 元素 —— 结果文字
      this.$failResult = document.getElementById('failResult');
      this.$successResult = document.getElementById('successResult');
      this.$failVel = document.getElementById('failVel');
      this.$failAlt = document.getElementById('failAlt');
      this.$successVel = document.getElementById('successVel');
      this.$successAlt = document.getElementById('successAlt');

      // 图表容器
      this.$failChartDom = document.getElementById('faultFailChart');
      this.$successChartDom = document.getElementById('faultSuccessChart');

      // 绑定滑块事件
      this._bindSliders();

      // 初始化滑块 max 值和显示值（根据一级发动机台数）
      this._syncSliderMax();
      this._syncSliderValues();

      // 初始化两个 ECharts 图表
      this._initFailChart();
      this._initSuccessChart();

      // 防抖计算函数（300ms，因为要算两次）
      this._debouncedCalc = debounce(function() {
        self._calculateFault();
      }, 300);

      // 订阅 rocket 和 engine 的变化
      store.subscribeMany(['rocket', 'engine'], function() {
        self._syncSliderMax(); // 发动机台数变化时更新滑块上限
        self._debouncedCalc();
      });

      // 监听窗口 resize 和自定义 chart-resize 事件，自适应两个图表
      function handleResize() {
        if (self.failChart) self.failChart.resize();
        if (self.successChart) self.successChart.resize();
      }
      window.addEventListener('resize', handleResize);
      window.addEventListener('chart-resize', handleResize);

      // 初始计算一次
      this._calculateFault();
    },

    /**
     * 绑定故障控制滑块事件
     */
    _bindSliders: function() {
      var self = this;

      // 故障时间
      if (this.$faultTime) {
        this.$faultTime.addEventListener('input', function() {
          var val = parseFloat(this.value);
          self.faultTime = val;
          if (self.$faultTimeVal) {
            self.$faultTimeVal.textContent = val;
          }
          self._debouncedCalc();
        });
        // 从 this 默认值初始化滑块位置和显示值
        var ftMin = parseFloat(this.$faultTime.min);
        var ftMax = parseFloat(this.$faultTime.max);
        var ftVal = this.faultTime;
        if (ftVal < ftMin) ftVal = ftMin;
        if (ftVal > ftMax) ftVal = ftMax;
        this.$faultTime.value = ftVal;
        this.faultTime = ftVal;
        if (this.$faultTimeVal) {
          this.$faultTimeVal.textContent = ftVal;
        }
      }

      // 失效发动机台数
      if (this.$faultEng) {
        this.$faultEng.addEventListener('input', function() {
          var val = parseInt(this.value, 10);
          self.failedEngines = val;
          if (self.$faultEngVal) {
            self.$faultEngVal.textContent = val;
          }
          self._debouncedCalc();
        });
      }

      // 推力下降百分比（失效发动机的推力剩余比例）
      if (this.$faultThrust) {
        this.$faultThrust.addEventListener('input', function() {
          var val = parseFloat(this.value);
          self.thrustReduction = val / 100; // 转成 0~1
          if (self.$faultThrustVal) {
            self.$faultThrustVal.textContent = val;
          }
          self._debouncedCalc();
        });
        // 从 this 默认值初始化滑块位置和显示值（thrustReduction 是 0~1 比例，滑块是百分比）
        var fthMin = parseFloat(this.$faultThrust.min);
        var fthMax = parseFloat(this.$faultThrust.max);
        var fthVal = this.thrustReduction * 100;
        if (fthVal < fthMin) fthVal = fthMin;
        if (fthVal > fthMax) fthVal = fthMax;
        this.$faultThrust.value = fthVal;
        this.thrustReduction = fthVal / 100;
        if (this.$faultThrustVal) {
          this.$faultThrustVal.textContent = fthVal;
        }
      }
    },

    /**
     * 根据一级发动机台数同步失效台数滑块的 max 值
     */
    _syncSliderMax: function() {
      var rocket = this.store.get('rocket');
      var engCount = rocket.stage1.engineCount;
      var maxFailed = Math.max(1, engCount - 1); // 至少保留1台正常

      if (this.$faultEng) {
        this.$faultEng.max = maxFailed;
        // 如果当前值超过上限，调整到上限
        if (parseInt(this.$faultEng.value, 10) > maxFailed) {
          this.$faultEng.value = maxFailed;
          this.failedEngines = maxFailed;
          if (this.$faultEngVal) {
            this.$faultEngVal.textContent = maxFailed;
          }
        }
      }
    },

    /**
     * 从 this 默认值同步初始值到 DOM 滑块
     * 在 _syncSliderMax 之后调用，此时 faultEng 的 max 已根据发动机台数调整
     */
    _syncSliderValues: function() {
      // 失效发动机台数（max 已在 _syncSliderMax 中根据发动机总数调整）
      if (this.$faultEng) {
        var feMin = parseInt(this.$faultEng.min, 10);
        var feMax = parseInt(this.$faultEng.max, 10);
        var feVal = this.failedEngines;
        if (feVal < feMin) feVal = feMin;
        if (feVal > feMax) feVal = feMax;
        this.$faultEng.value = feVal;
        this.failedEngines = feVal;
        if (this.$faultEngVal) {
          this.$faultEngVal.textContent = feVal;
        }
      }
      // faultTime 和 faultThrust 已在 _bindSliders 中初始化，
      // 此处不需要重复设置（它们的 min/max 不受发动机台数影响）
    },

    /**
     * 初始化无冗余（失败）图表
     */
    _initFailChart: function() {
      if (!this.$failChartDom || typeof echarts === 'undefined') return;

      this.failChart = echarts.init(this.$failChartDom);

      var danger = getCssVar('--danger') || '#ff4d4d';
      var muted = getCssVar('--muted') || '#9aa5bf';
      var rule = getCssVar('--rule') || '#1d2847';
      var ink = getCssVar('--ink') || '#f2f5fb';

      var option = {
        backgroundColor: 'transparent',
        title: {
          text: '速度 - 时间曲线',
          textStyle: {
            color: muted,
            fontSize: 11,
            fontWeight: 400
          },
          left: 10,
          top: 5
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(16, 24, 46, 0.95)',
          borderColor: rule,
          borderWidth: 1,
          textStyle: {
            color: ink,
            fontSize: 11
          },
          formatter: function(params) {
            var t = params[0].axisValue;
            var html = '<div style="font-weight:600;margin-bottom:4px;">t = ' + t + ' s</div>';
            params.forEach(function(p) {
              html += '<div>速度: <b>' + p.value + '</b> km/s</div>';
            });
            return html;
          }
        },
        grid: {
          left: 45,
          right: 15,
          top: 30,
          bottom: 25
        },
        xAxis: {
          type: 'category',
          name: '时间 (s)',
          nameTextStyle: { color: muted, fontSize: 10 },
          nameGap: 5,
          axisLine: { lineStyle: { color: rule } },
          axisLabel: { color: muted, fontSize: 10 },
          splitLine: { show: false }
        },
        yAxis: {
          type: 'value',
          name: '速度 (km/s)',
          nameTextStyle: { color: danger, fontSize: 10 },
          nameGap: 5,
          axisLine: { show: true, lineStyle: { color: danger } },
          axisLabel: { color: muted, fontSize: 10 },
          splitLine: {
            lineStyle: { color: rule, type: 'dashed' }
          }
        },
        series: [
          {
            name: '速度',
            type: 'line',
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: danger,
              width: 2
            },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(255, 77, 77, 0.2)' },
                  { offset: 1, color: 'rgba(255, 77, 77, 0.02)' }
                ]
              }
            },
            // 入轨速度阈值线
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: {
                color: muted,
                type: 'dashed',
                width: 1
              },
              label: {
                color: muted,
                fontSize: 9,
                formatter: '入轨速度 7.0 km/s'
              },
              data: [
                { yAxis: 7.0 }
              ]
            },
            // 故障点和失败点标记
            markPoint: {
              symbol: 'pin',
              symbolSize: 32,
              label: { fontSize: 9, fontWeight: 600 },
              data: []
            }
          }
        ]
      };

      this.failChart.setOption(option);
    },

    /**
     * 初始化有冗余（成功）图表
     */
    _initSuccessChart: function() {
      if (!this.$successChartDom || typeof echarts === 'undefined') return;

      this.successChart = echarts.init(this.$successChartDom);

      var success = getCssVar('--success') || '#2dd36f';
      var muted = getCssVar('--muted') || '#9aa5bf';
      var rule = getCssVar('--rule') || '#1d2847';
      var ink = getCssVar('--ink') || '#f2f5fb';

      var option = {
        backgroundColor: 'transparent',
        title: {
          text: '速度 - 时间曲线',
          textStyle: {
            color: muted,
            fontSize: 11,
            fontWeight: 400
          },
          left: 10,
          top: 5
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(16, 24, 46, 0.95)',
          borderColor: rule,
          borderWidth: 1,
          textStyle: {
            color: ink,
            fontSize: 11
          },
          formatter: function(params) {
            var t = params[0].axisValue;
            var html = '<div style="font-weight:600;margin-bottom:4px;">t = ' + t + ' s</div>';
            params.forEach(function(p) {
              html += '<div>速度: <b>' + p.value + '</b> km/s</div>';
            });
            return html;
          }
        },
        grid: {
          left: 45,
          right: 15,
          top: 30,
          bottom: 25
        },
        xAxis: {
          type: 'category',
          name: '时间 (s)',
          nameTextStyle: { color: muted, fontSize: 10 },
          nameGap: 5,
          axisLine: { lineStyle: { color: rule } },
          axisLabel: { color: muted, fontSize: 10 },
          splitLine: { show: false }
        },
        yAxis: {
          type: 'value',
          name: '速度 (km/s)',
          nameTextStyle: { color: success, fontSize: 10 },
          nameGap: 5,
          axisLine: { show: true, lineStyle: { color: success } },
          axisLabel: { color: muted, fontSize: 10 },
          splitLine: {
            lineStyle: { color: rule, type: 'dashed' }
          }
        },
        series: [
          {
            name: '速度',
            type: 'line',
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: success,
              width: 2
            },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(45, 211, 111, 0.2)' },
                  { offset: 1, color: 'rgba(45, 211, 111, 0.02)' }
                ]
              }
            },
            // 入轨速度阈值线
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: {
                color: muted,
                type: 'dashed',
                width: 1
              },
              label: {
                color: muted,
                fontSize: 9,
                formatter: '入轨速度 7.0 km/s'
              },
              data: [
                { yAxis: 7.0 }
              ]
            },
            // 故障点和入轨点标记
            markPoint: {
              symbol: 'pin',
              symbolSize: 32,
              label: { fontSize: 9, fontWeight: 600 },
              data: []
            }
          }
        ]
      };

      this.successChart.setOption(option);
    },

    /**
     * 计算两种故障场景并更新 UI
     */
    _calculateFault: function() {
      var store = this.store;
      var rocket = store.get('rocket');
      var engine = store.get('engine');

      var faultTime = this.faultTime;
      var failedEngines = this.failedEngines;
      var thrustReduction = this.thrustReduction;
      var maxBoost = this.maxBoost;

      // 场景一：无冗余策略
      var failResult = TrajectoryPhysics.calcAscent(
        rocket,
        engine,
        {
          faultTime: faultTime,
          failedEngines: failedEngines,
          thrustReduction: thrustReduction,
          withRedundancy: false
        }
      );

      // 场景二：有冗余策略
      var successResult = TrajectoryPhysics.calcAscent(
        rocket,
        engine,
        {
          faultTime: faultTime,
          failedEngines: failedEngines,
          thrustReduction: thrustReduction,
          withRedundancy: true,
          maxBoost: maxBoost
        }
      );

      // 存入 store
      store.set('fault', {
        without: failResult,
        with: successResult
      });

      // 更新结果文字
      this._updateResultText(failResult, successResult);

      // 更新两个图表
      this._updateFailChart(failResult);
      this._updateSuccessChart(successResult);
    },

    /**
     * 判断任务是否成功（基于是否入轨）
     * @param {Object} result 计算结果
     * @returns {Boolean} 是否成功
     */
    _isMissionSuccess: function(result) {
      return result && result.orbitInsertion && !result.missionFailed;
    },

    /**
     * 更新结果文字描述
     * @param {Object} failResult 无冗余计算结果
     * @param {Object} successResult 有冗余计算结果
     */
    _updateResultText: function(failResult, successResult) {
      var danger = getCssVar('--danger') || '#ff4d4d';
      var success = getCssVar('--success') || '#2dd36f';

      // 无冗余结果
      if (this.$failResult) {
        if (this._isMissionSuccess(failResult)) {
          this.$failResult.textContent = '成功入轨';
          this.$failResult.style.color = success;
        } else {
          var reason = failResult.failReason || '未达入轨条件';
          this.$failResult.textContent = '失败 — ' + reason;
          this.$failResult.style.color = danger;
        }
      }

      // 无冗余：最终速度和高度
      if (this.$failVel) {
        var vel = failResult.orbitInsertion ? failResult.orbitInsertion.velocity : failResult.finalVelocity;
        this.$failVel.textContent = vel.toFixed(2) + ' km/s';
      }
      if (this.$failAlt) {
        var alt = failResult.orbitInsertion ? failResult.orbitInsertion.altitude : failResult.finalAltitude;
        this.$failAlt.textContent = alt.toFixed(1) + ' km';
      }

      // 有冗余结果
      if (this.$successResult) {
        if (this._isMissionSuccess(successResult)) {
          this.$successResult.textContent = '成功入轨';
          this.$successResult.style.color = success;
        } else {
          var reason2 = successResult.failReason || '未达入轨条件';
          this.$successResult.textContent = '失败 — ' + reason2;
          this.$successResult.style.color = danger;
        }
      }

      // 有冗余：最终速度和高度
      if (this.$successVel) {
        var vel2 = successResult.orbitInsertion ? successResult.orbitInsertion.velocity : successResult.finalVelocity;
        this.$successVel.textContent = vel2.toFixed(2) + ' km/s';
      }
      if (this.$successAlt) {
        var alt2 = successResult.orbitInsertion ? successResult.orbitInsertion.altitude : successResult.finalAltitude;
        this.$successAlt.textContent = alt2.toFixed(1) + ' km';
      }
    },

    /**
     * 更新无冗余（失败）图表
     * @param {Object} result 计算结果
     */
    _updateFailChart: function(result) {
      if (!this.failChart) return;

      var danger = getCssVar('--danger') || '#ff4d4d';
      var warning = getCssVar('--warning') || '#ffc107';

      // 速度数据（已为 km/s）
      var velocityData = result.velocity;

      // 构造标记点
      var markPoints = [];

      // 故障点（用故障时间对应的速度）
      var faultVel = this._getVelocityAtTime(result, this.faultTime);
      if (faultVel !== null && faultVel !== undefined) {
        markPoints.push({
          name: '故障',
          coord: [this.faultTime, faultVel],
          value: '故障',
          itemStyle: { color: warning },
          label: { color: '#000', fontSize: 9, fontWeight: 600 }
        });
      }

      // 任务失败点（如果失败了）
      if (result.missionFailed) {
        var failIdx = result.velocity.length - 1;
        markPoints.push({
          name: '失败',
          coord: [result.time[failIdx], result.velocity[failIdx]],
          value: '失败',
          itemStyle: { color: danger },
          label: { color: '#fff', fontSize: 9, fontWeight: 600 }
        });
      } else if (result.orbitInsertion) {
        // 如果没失败，标记入轨点
        markPoints.push({
          name: '入轨',
          coord: [result.orbitInsertion.time, result.orbitInsertion.velocity],
          value: '入轨',
          itemStyle: { color: '#2dd36f' },
          label: { color: '#000', fontSize: 9, fontWeight: 600 }
        });
      }

      this.failChart.setOption({
        xAxis: { data: result.time },
        series: [{
          data: velocityData,
          markPoint: { data: markPoints }
        }]
      });
    },

    /**
     * 更新有冗余（成功）图表
     * @param {Object} result 计算结果
     */
    _updateSuccessChart: function(result) {
      if (!this.successChart) return;

      var success = getCssVar('--success') || '#2dd36f';
      var warning = getCssVar('--warning') || '#ffc107';
      var danger = getCssVar('--danger') || '#ff4d4d';

      // 速度数据（已为 km/s）
      var velocityData = result.velocity;

      // 构造标记点
      var markPoints = [];

      // 故障点
      var faultVel = this._getVelocityAtTime(result, this.faultTime);
      if (faultVel !== null && faultVel !== undefined) {
        markPoints.push({
          name: '故障',
          coord: [this.faultTime, faultVel],
          value: '故障',
          itemStyle: { color: warning },
          label: { color: '#000', fontSize: 9, fontWeight: 600 }
        });
      }

      // 入轨点（如果成功入轨）
      if (result.orbitInsertion && !result.missionFailed) {
        markPoints.push({
          name: '入轨',
          coord: [result.orbitInsertion.time, result.orbitInsertion.velocity],
          value: '入轨',
          itemStyle: { color: success },
          label: { color: '#000', fontSize: 9, fontWeight: 600 }
        });
      } else if (result.missionFailed) {
        // 如果也失败了
        var failIdx = result.velocity.length - 1;
        markPoints.push({
          name: '失败',
          coord: [result.time[failIdx], result.velocity[failIdx]],
          value: '失败',
          itemStyle: { color: danger },
          label: { color: '#fff', fontSize: 9, fontWeight: 600 }
        });
      }

      this.successChart.setOption({
        xAxis: { data: result.time },
        series: [{
          data: velocityData,
          markPoint: { data: markPoints }
        }]
      });
    },

    /**
     * 根据时间查找对应高度（线性插值）
     * @param {Object} result 计算结果
     * @param {Number} t 目标时间
     * @returns {Number|null} 高度值（km）
     */
    _getAltitudeAtTime: function(result, t) {
      if (!result.time || !result.altitude) return null;
      var times = result.time;
      var alts = result.altitude;

      // 找到第一个 >= t 的索引
      for (var i = 0; i < times.length; i++) {
        if (times[i] >= t) {
          if (i === 0) return alts[0];
          // 线性插值
          var t0 = times[i - 1];
          var t1 = times[i];
          var a0 = alts[i - 1];
          var a1 = alts[i];
          if (t1 === t0) return a0;
          var ratio = (t - t0) / (t1 - t0);
          return Number((a0 + ratio * (a1 - a0)).toFixed(2));
        }
      }
      // 超过最后一个时间点，返回最后一个高度
      return alts[alts.length - 1];
    },

    /**
     * 根据时间查找对应速度（线性插值）
     * @param {Object} result 计算结果
     * @param {Number} t 目标时间
     * @returns {Number|null} 速度值（km/s）
     */
    _getVelocityAtTime: function(result, t) {
      if (!result.time || !result.velocity) return null;
      var times = result.time;
      var vels = result.velocity;

      // 找到第一个 >= t 的索引
      for (var i = 0; i < times.length; i++) {
        if (times[i] >= t) {
          if (i === 0) return Number(vels[0].toFixed(2));
          // 线性插值
          var t0 = times[i - 1];
          var t1 = times[i];
          var v0 = vels[i - 1];
          var v1 = vels[i];
          if (t1 === t0) return Number(v0.toFixed(2));
          var ratio = (t - t0) / (t1 - t0);
          return Number((v0 + ratio * (v1 - v0)).toFixed(2));
        }
      }
      // 超过最后一个时间点，返回最后一个速度
      return Number(vels[vels.length - 1].toFixed(2));
    }
  };

  // 挂在 window 上
  global.Module5Fault = Module5Fault;

})(window);
