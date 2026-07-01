/**
 * 中央状态管理 — 发布订阅模式
 * 所有模块通过 Store 共享数据，一处变更，订阅者自动更新
 * 支持批量更新（batch）以减少重复计算
 */
(function(global) {
  'use strict';

  // 默认状态
  var defaultState = {
    rocket: {
      stages: 2,
      stage1: {
        dryMass: 25000,       // kg (25t)
        wetMass: 300000,      // kg (300t, 推进剂275t)
        engineCount: 9,
        thrustPerEngine: 550000  // N (550kN 海平面额定推力，起飞TWR≈1.5)
      },
      stage2: {
        dryMass: 4000,        // kg (4t)
        wetMass: 29000,       // kg (29t, 推进剂25t)
        engineCount: 1,
        thrustPerEngine: 700000  // N (700kN 海平面基准，高空真空推力≈840kN)
      },
      stage3: {
        dryMass: 1500,        // kg
        wetMass: 8000,        // kg
        engineCount: 1,
        thrustPerEngine: 80000  // N
      },
      fairingDiameter: 3.7,    // m (猎鹰9级别直径)
      payloadMass: 10000       // kg (10t载荷)
    },
    engine: {
      ofRatio: 3.4,
      chamberPressure: 10,    // MPa
      areaRatio: 40,          // 喷管面积比
      propellant: 'LOX/LCH4'
    },
    // 计算结果（由模块三、四、五填充）
    ascent: null,
    recovery: null,
    fault: null
  };

  function Store() {
    this.state = deepClone(defaultState);
    this.listeners = {}; // path -> [callback]
    this._batchDepth = 0;
    this._batchChangedPaths = [];
    this._batchTimer = null;
  }

  // 深拷贝
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // 按路径获取值，如 'rocket.stage1.dryMass'
  Store.prototype.get = function(path) {
    var parts = path.split('.');
    var val = this.state;
    for (var i = 0; i < parts.length; i++) {
      if (val === undefined || val === null) return undefined;
      val = val[parts[i]];
    }
    return val;
  };

  // 获取整个 state
  Store.prototype.getState = function() {
    return this.state;
  };

  // 按路径设置值
  Store.prototype.set = function(path, value) {
    var parts = path.split('.');
    var obj = this.state;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!obj[parts[i]]) obj[parts[i]] = {};
      obj = obj[parts[i]];
    }
    obj[parts[parts.length - 1]] = value;

    // 批量模式下收集变更路径，结束后统一通知
    if (this._batchDepth > 0) {
      if (this._batchChangedPaths.indexOf(path) === -1) {
        this._batchChangedPaths.push(path);
      }
      return;
    }

    this._notify(path);
  };

  // 批量设置
  Store.prototype.setAll = function(obj) {
    var self = this;
    this.batch(function() {
      for (var key in obj) {
        if (obj.hasOwnProperty(key)) {
          self.set(key, obj[key]);
        }
      }
    });
  };

  /**
   * 批量更新：在回调中执行多次 set，结束后统一通知一次
   * 避免多次连续变更触发重复计算
   * @param {Function} fn 包含多次 set 操作的回调
   */
  Store.prototype.batch = function(fn) {
    this._batchDepth++;
    try {
      fn();
    } finally {
      this._batchDepth--;
      if (this._batchDepth === 0 && this._batchChangedPaths.length > 0) {
        var paths = this._batchChangedPaths.slice();
        this._batchChangedPaths = [];
        // 收集所有受影响的父路径，去重后通知
        var allPaths = this._collectParentPaths(paths);
        // 通知所有唯一路径
        var notified = {};
        for (var i = 0; i < allPaths.length; i++) {
          var p = allPaths[i];
          if (!notified[p]) {
            notified[p] = true;
            this._notifyListeners(p, p);
          }
        }
      }
    }
  };

  // 收集所有路径及其父路径
  Store.prototype._collectParentPaths = function(paths) {
    var result = [];
    for (var i = 0; i < paths.length; i++) {
      var parts = paths[i].split('.');
      for (var j = parts.length; j >= 1; j--) {
        var p = parts.slice(0, j).join('.');
        if (result.indexOf(p) === -1) {
          result.push(p);
        }
      }
    }
    return result;
  };

  // 订阅路径变化
  Store.prototype.subscribe = function(path, callback) {
    if (!this.listeners[path]) {
      this.listeners[path] = [];
    }
    this.listeners[path].push(callback);
  };

  // 订阅多个路径
  Store.prototype.subscribeMany = function(paths, callback) {
    var self = this;
    paths.forEach(function(p) {
      self.subscribe(p, callback);
    });
  };

  // 通知变更（完整路径通知 + 父路径通知）
  Store.prototype._notify = function(changedPath) {
    this._notifyListeners(changedPath, changedPath);
  };

  // 内部：通知指定路径的所有监听器
  Store.prototype._notifyListeners = function(listenerPath, changedPath) {
    // 通知精确匹配的
    if (this.listeners[listenerPath]) {
      this.listeners[listenerPath].forEach(function(cb) {
        try { cb(changedPath); } catch (e) { console.error(e); }
      });
    }

    // 通知父路径（通配符模式）
    // 例如 rocket.stage1.dryMass 变化时，rocket.stage1 和 rocket 的订阅者也收到通知
    var parts = listenerPath.split('.');
    for (var i = parts.length - 1; i > 0; i--) {
      var parentPath = parts.slice(0, i).join('.');
      if (this.listeners[parentPath]) {
        this.listeners[parentPath].forEach(function(cb) {
          try { cb(changedPath); } catch (e) { console.error(e); }
        });
      }
    }
  };

  global.Store = Store;

})(window);
