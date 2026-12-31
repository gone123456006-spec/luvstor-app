const mongoose = require('mongoose');

const appSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, maxlength: 100 },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    updatedByEmail: { type: String, default: '' },
  },
  { timestamps: true, collection: 'admin_settings' },
);

module.exports =
  mongoose.models.AppSetting || mongoose.model('AppSetting', appSettingSchema);
