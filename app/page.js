"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "../lib/supabase";
import AuthGuard, { useSalonRole } from "./components/AuthGuard";
import BackupButton from "./components/BackupButton";

// تحويل الأرقام العربية إلى إنجليزية وتنظيف رقم الهاتف
function normalizePhone(value) {
  return String(value || "")
    .replace(/[٠-٩]/g, (digit) =>
      String(digit.charCodeAt(0) - 0x0660)
    )
    .replace(/[۰-۹]/g, (digit) =>
      String(digit.charCodeAt(0) - 0x06f0)
    )
    .replace(/\D/g, "");
}

const todayDate = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const money = (value) =>
  Number(value || 0).toLocaleString("ar-EG", {
    maximumFractionDigits: 2,
  }) + " جنيه";

const inputStyle = {
  width: "100%",
  padding: "13px 14px",
  border: "1px solid #e7cfda",
  borderRadius: "10px",
  background: "#fff",
  color: "#422536",
  fontSize: "17px",
  outline: "none",
};

const labelStyle = {
  display: "block",
  marginBottom: "8px",
  color: "#6e4056",
  fontWeight: "bold",
  fontSize: "16px",
};

function Dashboard() {
  const router = useRouter();
  const { role } = useSalonRole();

  const [stats, setStats] = useState({
    customers: 0,
    bookings: 0,
    revenue: 0,
    expenses: 0,
    profit: 0,
  });

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  // بيانات شاشة الاستقبال
  const [services, setServices] = useState([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const customerPhoneRef = useRef("");
  const [customerFound, setCustomerFound] = useState(null);
  const [customerMessage, setCustomerMessage] = useState("");
  const [customerMatches, setCustomerMatches] = useState([]);
  const [selectedServices, setSelectedServices] = useState([]);
  const [serviceToAdd, setServiceToAdd] = useState("");
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceResultsOpen, setServiceResultsOpen] = useState(false);
  const servicePickerRef = useRef(null);

  const [bookingDate, setBookingDate] = useState(todayDate());
  const [bookingTime, setBookingTime] = useState("");
  const [notes, setNotes] = useState("");

  // بيانات الخصم والتحصيل
  const [discountAmount, setDiscountAmount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("cash");

  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState("");
  const [formError, setFormError] = useState("");

  const today = todayDate();

  async function handleLogout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      alert("تعذر تسجيل الخروج: " + error.message);
      return;
    }

    router.replace("/login");
  }

  async function loadServices() {
    const { data, error } = await supabase
      .from("services")
      .select("*")
      .eq("active", true)
      .order("service_name");

    if (error) {
      console.error("Services Error:", error);
      setFormError("تعذر تحميل الخدمات: " + error.message);
      return;
    }

    setServices(data || []);
  }

  async function loadDashboard({ showLoading = true } = {}) {
    if (showLoading) setLoading(true);
    setErrorMessage("");

    try {
      const [
        customersResult,
        bookingsResult,
        servicesResult,
        expensesResult,
        bookingServicesResult,
        paymentsResult,
        revenuesResult,
      ] = await Promise.all([
        supabase.from("customers").select("*"),
        supabase.from("bookings").select("*"),
        supabase.from("services").select("*"),
        supabase.from("expenses").select("*"),
        supabase.from("booking_services").select("*"),
        supabase.from("booking_payments").select("*"),
        supabase.from("booking_revenues").select("*"),
      ]);

      const error =
        customersResult.error ||
        bookingsResult.error ||
        servicesResult.error ||
        expensesResult.error ||
        bookingServicesResult.error ||
        paymentsResult.error ||
        revenuesResult.error;

      if (error) throw error;

      const customers = customersResult.data || [];
      const bookings = bookingsResult.data || [];
      const allServices = servicesResult.data || [];
      const expenses = expensesResult.data || [];
      const bookingServices = bookingServicesResult.data || [];
      const payments = paymentsResult.data || [];
      const revenues = revenuesResult.data || [];

      const customersById = new Map(
        customers.map((customer) => [
          String(customer.id),
          customer,
        ])
      );

      const servicesById = new Map(
        allServices.map((service) => [
          String(service.id),
          service,
        ])
      );

      const bookingServicesByBookingId = new Map();

      bookingServices.forEach((item) => {
        const bookingId = String(item.booking_id);

        if (!bookingServicesByBookingId.has(bookingId)) {
          bookingServicesByBookingId.set(bookingId, []);
        }

        bookingServicesByBookingId.get(bookingId).push(item);
      });

      const paymentsByBookingId = new Map();

      payments.forEach((payment) => {
        const bookingId = String(payment.booking_id);

        if (!paymentsByBookingId.has(bookingId)) {
          paymentsByBookingId.set(bookingId, 0);
        }

        paymentsByBookingId.set(
          bookingId,
          paymentsByBookingId.get(bookingId) +
            Number(payment.amount || 0)
        );
      });

      const todayBookings = bookings.filter(
        (booking) => booking.booking_date === today
      );

      const todayExpenses = expenses
        .filter((expense) => expense.expense_date === today)
        .reduce(
          (sum, expense) => sum + Number(expense.amount || 0),
          0
        );

      // الإيراد يُسجل عند حفظ الفاتورة مباشرةً
      const todayRevenue = revenues
        .filter((revenue) => revenue.revenue_date === today)
        .reduce(
          (sum, revenue) => sum + Number(revenue.amount || 0),
          0
        );

      setStats({
        customers: customers.length,
        bookings: bookings.length,
        revenue: todayRevenue,
        expenses: todayExpenses,
        profit: todayRevenue - todayExpenses,
      });

    } catch (error) {
      console.error("Dashboard Error:", error);
      setErrorMessage(
        "تعذر تحميل بيانات لوحة التحكم: " + error.message
      );
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
    loadServices();
  }, []);

  // إغلاق قائمة الخدمات عند الضغط أو اللمس خارجها
  useEffect(() => {
    function handleOutsideClick(event) {
      if (
        servicePickerRef.current &&
        !servicePickerRef.current.contains(event.target)
      ) {
        setServiceResultsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, []);

  // البحث عن العميلة برقم الهاتف
  async function findCustomer(phoneValue = customerPhone) {
    const phone = normalizePhone(phoneValue);

    setFormError("");
    setFormMessage("");
    setCustomerFound(null);
    setCustomerName("");
    setCustomerMessage("");

    if (phone.length !== 11) {
      return;
    }

    setCustomerMessage("جاري البحث عن العميلة...");

    const { data, error } = await supabase
      .from("customers")
      .select("*")
      .eq("phone", phone)
      .limit(2);

    if (customerPhoneRef.current !== phone) {
      return;
    }

    if (error) {
      setCustomerMessage("");
      setFormError("تعذر البحث عن العميلة: " + error.message);
      return;
    }

    if (data && data.length > 0) {
      const customer = data[0];

      setCustomerFound(customer);
      setCustomerName(customer.full_name || "");

      setCustomerMessage(
        data.length > 1
          ? "تم العثور على أكثر من سجل بنفس الرقم، سيتم استخدام أول سجل."
          : "تم العثور على العميلة المسجلة."
      );
    } else {
      setCustomerFound(null);
      setCustomerName("");
      setCustomerMessage(
        "رقم جديد — اكتبي اسم العميلة وسيتم تسجيلها عند حفظ الفاتورة."
      );
    }
  }

  // البحث بالاسم وعرض العميلات المطابقات مع أرقامهن إن وجدت
  useEffect(() => {
    const query = customerName.trim();
    if (customerFound || query.length < 2) {
      setCustomerMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id, full_name, phone")
        .ilike("full_name", `%${query}%`)
        .limit(8);
      if (!cancelled && !error) setCustomerMatches(data || []);
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [customerName, customerFound]);

  function selectCustomerByName(customer) {
    setCustomerFound(customer);
    setCustomerName(customer.full_name || "");
    const phone = normalizePhone(customer.phone || "");
    customerPhoneRef.current = phone;
    setCustomerPhone(phone);
    setCustomerMatches([]);
    setCustomerMessage(phone ? "تم العثور على العميلة ورقم هاتفها." : "تم العثور على العميلة بدون رقم هاتف.");
  }

  // البحث التلقائي بعد إدخال رقم الهاتف
  useEffect(() => {
    const phone = normalizePhone(customerPhone);

    if (phone.length !== 11) return;

    const timer = setTimeout(() => {
      findCustomer(phone);
    }, 400);

    return () => clearTimeout(timer);
  }, [customerPhone]);

  function addService() {
    setFormError("");
    setFormMessage("");

    if (!serviceToAdd) {
      setFormError("اختاري خدمة أولاً");
      return;
    }

    const service = services.find(
      (item) => String(item.id) === String(serviceToAdd)
    );

    if (!service) {
      setFormError("الخدمة المختارة غير موجودة");
      return;
    }

    const alreadyAdded = selectedServices.some(
      (item) => String(item.id) === String(service.id)
    );

    if (alreadyAdded) {
      setFormError("الخدمة موجودة بالفعل في الفاتورة");
      return;
    }

    setSelectedServices((prev) => [
      ...prev,
      {
        id: service.id,
        service_name: service.service_name,
        price: Number(service.price || 0),
      },
    ]);

    setServiceToAdd("");
    setServiceSearch("");
    setServiceResultsOpen(false);
  }

  function removeService(serviceId) {
    setSelectedServices((prev) =>
      prev.filter((item) => String(item.id) !== String(serviceId))
    );
  }

  const invoiceTotal = selectedServices.reduce(
    (sum, service) => sum + Number(service.price || 0),
    0
  );

  const discountValue = Math.max(0, Number(discountAmount || 0));
  const netInvoiceTotal = Math.max(0, invoiceTotal - discountValue);
  const filteredServices = services.filter((service) =>
    String(service.service_name || "")
      .toLowerCase()
      .includes(serviceSearch.trim().toLowerCase())
  );

  // تجهيز نموذج فاتورة جديدة
  function resetInvoiceForm() {
    setCustomerName("");
    setCustomerPhone("");
    customerPhoneRef.current = "";
    setCustomerFound(null);
    setCustomerMessage("");
    setCustomerMatches([]);
    setSelectedServices([]);
    setServiceToAdd("");
    setServiceSearch("");
    setServiceResultsOpen(false);
    setBookingDate(todayDate());
    setBookingTime("");
    setNotes("");
    setDiscountAmount("0");
    setPaymentMethod("cash");
  }

  // حفظ الفاتورة وتسجيل تحصيل قيمتها بطريقة الدفع المختارة
  async function saveInvoice(event) {
    event.preventDefault();

    setFormError("");
    setFormMessage("");

    const name = customerName.trim();
    const phone = normalizePhone(customerPhone);

    const discount = Number(discountAmount || 0);
    const netTotal = invoiceTotal - discount;

    if (!name) {
      setFormError("اكتبي اسم العميلة");
      return;
    }

    if (phone && phone.length !== 11) {
      setFormError("رقم الهاتف يجب أن يتكون من 11 رقمًا");
      return;
    }

    if (selectedServices.length === 0) {
      setFormError("أضيفي خدمة واحدة على الأقل للفاتورة");
      return;
    }

    if (!Number.isFinite(discount) || discount < 0) {
      setFormError("قيمة الخصم غير صحيحة");
      return;
    }

    if (discount > invoiceTotal) {
      setFormError("الخصم لا يمكن أن يكون أكبر من إجمالي الخدمات");
      return;
    }

    try {
      setSaving(true);

      let customer = customerFound;

      let existingCustomers = null;
      if (phone) {
        const result = await supabase
          .from("customers")
          .select("*")
          .eq("phone", phone)
          .limit(1);
        if (result.error) throw result.error;
        existingCustomers = result.data;
      } else if (customerFound?.id) {
        existingCustomers = [customerFound];
      } else {
        const result = await supabase
          .from("customers")
          .select("*")
          .ilike("full_name", name)
          .is("phone", null)
          .limit(1);
        if (result.error) throw result.error;
        existingCustomers = result.data;
      }

      if (existingCustomers && existingCustomers.length > 0) {
        customer = existingCustomers[0];
      } else {
        const { data: newCustomer, error: customerError } =
          await supabase
            .from("customers")
            .insert({
              full_name: name,
              phone: phone || null,
            })
            .select()
            .single();

        if (customerError) throw customerError;

        customer = newCustomer;
      }

      // إنشاء الحجز وحفظ الخصم
      const { data: newBooking, error: bookingError } =
        await supabase
          .from("bookings")
          .insert({
            customer_id: customer.id,
            service_id: selectedServices[0].id,
            booking_date: bookingDate || todayDate(),
            booking_time:
              bookingTime || new Date().toTimeString().slice(0, 8),
            status: "pending",
            notes: notes.trim(),
            discount_amount: discount,
          })
          .select()
          .single();

      if (bookingError) throw bookingError;

      // حفظ جميع خدمات الفاتورة بالأسعار وقت الحجز
      const rows = selectedServices.map((service) => ({
        booking_id: newBooking.id,
        service_id: service.id,
        price: service.price,
      }));

      const { error: servicesError } = await supabase
        .from("booking_services")
        .insert(rows);

      if (servicesError) {
        // محاولة حذف الحجز إذا فشل حفظ الخدمات
        await supabase.from("bookings").delete().eq("id", newBooking.id);
        throw servicesError;
      }

      // تسجيل تحصيل صافي الفاتورة مرة واحدة عند حفظها
      if (netTotal > 0) {
        const { error: paymentError } = await supabase
          .from("booking_payments")
          .insert({
            booking_id: newBooking.id,
            amount: netTotal,
            payment_method: paymentMethod,
            payment_date: todayDate(),
            notes: "تحصيل الفاتورة عند إنشائها",
          });

        if (paymentError) {
          await supabase.from("booking_services").delete().eq("booking_id", newBooking.id);
          await supabase.from("bookings").delete().eq("id", newBooking.id);
          throw paymentError;
        }
      }

      // تسجيل إيراد الفاتورة فور حفظها ليظهر مباشرة في ملخص إيراد اليوم.
      if (netTotal > 0) {
        const { error: revenueError } = await supabase
          .from("booking_revenues")
          .insert({
            booking_id: newBooking.id,
            amount: netTotal,
            revenue_date: todayDate(),
          });

        if (revenueError) {
          await supabase.from("booking_payments").delete().eq("booking_id", newBooking.id);
          await supabase.from("booking_services").delete().eq("booking_id", newBooking.id);
          await supabase.from("bookings").delete().eq("id", newBooking.id);
          throw revenueError;
        }
      }

      setFormMessage(
        `تم حفظ الفاتورة وتسجيل إيرادها بنجاح — رقم الفاتورة: ${newBooking.id}. ` +
          `صافي الفاتورة: ${money(netTotal)}. ` +
          `طريقة الدفع: ${paymentMethod === "cash" ? "كاش" : paymentMethod === "instapay" ? "إنستا باي" : "فودافون كاش"}.` +
          "تم إضافة الإيراد إلى ملخص اليوم مباشرةً."
      );

      resetInvoiceForm();

      await loadDashboard({ showLoading: false });
    } catch (error) {
      console.error("Save Invoice Error:", error);
      setFormError("تعذر حفظ الفاتورة: " + error.message);
    } finally {
      setSaving(false);
    }
  }

  const cards = [
    {
      title: "عدد العميلات",
      value: stats.customers,
      color: "#d6ad69",
      icon: "👩",
    },
    {
      title: "إجمالي الحجوزات",
      value: stats.bookings,
      color: "#b98aa9",
      icon: "📅",
    },
    {
      title: "إيراد اليوم",
      value: money(stats.revenue),
      color: "#65a786",
      icon: "💰",
    },
    {
      title: "مصروفات اليوم",
      value: money(stats.expenses),
      color: "#d8798c",
      icon: "🧾",
    },
    {
      title: "صافي اليوم",
      value: money(stats.profit),
      color: "#d6ad69",
      icon: "✨",
    },
  ];

  const links = [
    {
      title: "إدارة العميلات",
      description: "إضافة وتعديل بيانات العميلات",
      href: "/customers",
      icon: "👩‍💼",
    },
    {
      title: "الخدمات والأسعار",
      description: "إدارة خدمات الصالون وأسعارها",
      href: "/services",
      icon: "💇‍♀️",
    },
    {
      title: "إدارة الحجوزات",
      description: "متابعة المواعيد وحالات الحجز",
      href: "/bookings",
      icon: "📅",
    },
    {
      title: "الحسابات والتقارير",
      description: "الإيرادات والمصروفات والأرباح",
      href: "/accounting",
      icon: "📊",
    },
    {
      title: "إضافة مصروف",
      description: "تسجيل مصروف جديد",
      href: "/expenses",
      icon: "➕",
    },
  ];

  const sectionStyle = {
    background: "#fff",
    border: "1px solid #ead9e2",
    borderRadius: "18px",
    padding: "22px",
    boxShadow: "0 5px 18px rgba(50, 20, 40, .12)",
  };

  return (
    <main
      className="dashboard-main"
      dir="rtl"
      style={{
        maxWidth: "1300px",
        width: "100%",
        margin: "auto",
        padding: "24px",
        fontFamily: "Arial, sans-serif",
        background: "#211722",
        minHeight: "100vh",
        color: "#f8edf3",
      }}
    >
      <style>{`
        * {
          box-sizing: border-box;
        }

        html,
        body {
          max-width: 100%;
          overflow-x: hidden;
        }

        .dashboard-main {
          width: 100%;
          min-width: 0;
          font-size: 17px;
          line-height: 1.75;
        }

        .dashboard-main h1,
        .dashboard-main h2,
        .dashboard-main h3 {
          line-height: 1.5;
        }

        .dashboard-main input,
        .dashboard-main select,
        .dashboard-main textarea {
          line-height: 1.6;
        }

        .dashboard-main button,
        .dashboard-main input,
        .dashboard-main select,
        .dashboard-main textarea {
          max-width: 100%;
          font-family: Arial, sans-serif;
        }

        .dashboard-link {
          transition: transform .2s, box-shadow .2s;
        }

        .dashboard-link:hover {
          transform: translateY(-4px);
          box-shadow: 0 9px 22px rgba(0,0,0,.25);
        }

        .dashboard-table tr:hover {
          background: #fff7fa;
        }

        .gold-button {
          background: linear-gradient(135deg,#e6c58c,#b88b4a);
          color: #382333;
          border: none;
          border-radius: 10px;
          padding: 12px 19px;
          font-weight: bold;
          cursor: pointer;
          white-space: nowrap;
        }

        .dark-button {
          background: #51374c;
          color: white;
          border: 1px solid #80617a;
          border-radius: 10px;
          padding: 11px 16px;
          cursor: pointer;
        }

        .dashboard-table-wrap {
          width: 100%;
          max-width: 100%;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
        }

        .dashboard-card-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit,minmax(195px,1fr));
          gap: 16px;
          margin-bottom: 28px;
        }

        .dashboard-links-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit,minmax(190px,1fr));
          gap: 15px;
        }

        .dashboard-section {
          min-width: 0;
        }

        .invoice-grid {
          min-width: 0;
        }

        .invoice-grid > * {
          min-width: 0;
        }

        .invoice-form-card {
          background: linear-gradient(145deg,#3c2b3e,#302433);
          border: 1px solid #80617a;
          border-radius: 16px;
          padding: 20px;
          box-shadow: 0 5px 18px rgba(0,0,0,.16);
        }

        .invoice-form-card label {
          color: #f1dfeb;
          font-weight: 700;
        }

        .invoice-form-card input,
        .invoice-form-card select,
        .invoice-form-card textarea {
          border: 1px solid #cdb7c7 !important;
          border-radius: 11px !important;
          background: #fff !important;
          color: #382337 !important;
          box-shadow: 0 2px 7px rgba(0,0,0,.08);
        }

        .invoice-section-heading {
          display: flex;
          align-items: center;
          gap: 10px;
          color: #f0d6a8;
          margin: 0 0 16px;
          padding-bottom: 11px;
          border-bottom: 1px solid #765d70;
        }

        .invoice-details-card {
          background: linear-gradient(160deg,#fff 0%,#fffafd 100%);
          color: #422536;
          border: 1px solid #e2cad7;
          border-radius: 20px;
          padding: 24px;
          box-shadow: 0 10px 28px rgba(74,35,60,.13);
        }

        .invoice-details-card h3 {
          font-size: 24px !important;
          font-weight: 800;
          line-height: 1.5;
        }

        .invoice-details-card p {
          font-size: 17px;
          line-height: 1.8;
        }

        .invoice-empty-state {
          display: flex;
          align-items: center;
          gap: 12px;
          min-height: 76px;
          padding: 14px 18px;
          margin-bottom: 16px;
          border: 1px dashed #d9bccc;
          border-radius: 14px;
          background: #fff8fb;
          color: #79586d;
        }

        .invoice-empty-state span {
          display: grid;
          place-items: center;
          width: 42px;
          height: 42px;
          flex: 0 0 42px;
          border-radius: 12px;
          background: #f3e6ee;
          font-size: 21px;
        }

        .invoice-empty-state p {
          margin: 0;
          font-size: 16px;
          line-height: 1.6;
        }

        .invoice-service-list {
          display: grid;
          gap: 9px;
          margin-bottom: 18px;
        }

        .invoice-service-row {
          display: grid;
          grid-template-columns: minmax(0,1fr) auto auto;
          align-items: center;
          gap: 14px;
          padding: 13px 16px;
          border: 1px solid #eee0e8;
          border-radius: 14px;
          background: #fff;
        }

        .invoice-service-row:nth-child(even) { background: #fff9fc; }

        .invoice-service-name {
          display: flex;
          align-items: center;
          gap: 11px;
          min-width: 0;
          color: #422536;
          font-size: 17px;
          font-weight: 700;
        }

        .invoice-service-number {
          display: grid;
          place-items: center;
          width: 32px;
          height: 32px;
          flex: 0 0 32px;
          border-radius: 10px;
          background: #f4e8ef;
          color: #70445f;
          font-size: 14px;
          font-weight: 800;
        }

        .invoice-service-price {
          color: #795324;
          white-space: nowrap;
          font-size: 17px;
        }

        .invoice-remove-button {
          border: 1px solid #f0d1d8;
          border-radius: 9px;
          padding: 7px 12px;
          background: #fff4f5;
          color: #a84358;
          font-size: 14px;
          font-weight: 700;
          cursor: pointer;
        }

        .invoice-summary-grid {
          display: grid;
          grid-template-columns: repeat(3,minmax(0,1fr));
          gap: 12px;
          margin-top: 16px;
        }

        .invoice-summary-item {
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 9px;
          min-width: 0;
          min-height: 94px;
          padding: 16px 18px;
          border: 1px solid #e7d4df;
          border-radius: 15px;
          background: linear-gradient(145deg,#fff9fc,#f5eaf0);
        }

        .invoice-summary-item > span,
        .invoice-summary-item > label {
          color: #735267;
          font-size: 15px;
          font-weight: 700;
        }

        .invoice-summary-item > strong {
          color: #865829;
          font-size: 22px;
          line-height: 1.4;
        }

        .invoice-discount-input {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .invoice-discount-input input {
          width: 100%;
          min-width: 0;
          padding: 9px 11px !important;
          font-size: 17px !important;
        }

        .invoice-discount-input span {
          flex: 0 0 auto;
          color: #735267;
          font-size: 14px;
        }

        .invoice-summary-total {
          border-color: #d6b779;
          background: linear-gradient(135deg,#fbf1dc,#ead2a7);
        }

        .invoice-summary-total > strong {
          color: #2d744e;
          font-size: 24px;
        }

        .invoice-payment-row {
          display: grid;
          grid-template-columns: 180px minmax(0,1fr);
          align-items: center;
          gap: 12px;
          margin-top: 14px;
          padding: 14px 16px;
          border: 1px solid #eee0e8;
          border-radius: 14px;
          background: #fff;
        }

        .invoice-payment-row label {
          color: #6e4056;
          font-size: 16px;
          font-weight: 700;
        }

        .invoice-payment-row select { min-width: 0; }
        .invoice-save-button { min-height: 56px !important; font-size: 19px !important; letter-spacing: .2px; box-shadow: 0 5px 15px rgba(184,139,74,.24); }
        .invoice-save-button { min-height: 56px !important; font-size: 19px !important; letter-spacing: .2px; box-shadow: 0 5px 15px rgba(184,139,74,.24); }

        .invoice-phone-row {
          display: flex;
          gap: 8px;
          width: 100%;
        }

        .invoice-phone-row input {
          min-width: 0;
          flex: 1;
        }

        @media (max-width: 600px) {
          .dashboard-main {
            padding: 12px !important;
          }

          .invoice-details-card {
            padding: 17px !important;
            border-radius: 16px !important;
          }

          .invoice-empty-state {
            min-height: 66px;
            padding: 11px 12px;
          }

          .invoice-details-card h3 {
            font-size: 21px !important;
          }

          .invoice-summary-grid {
            grid-template-columns: minmax(0,1fr) !important;
            gap: 9px;
          }

          .invoice-summary-item {
            min-height: 76px;
            padding: 13px 15px;
          }

          .invoice-payment-row {
            grid-template-columns: minmax(0,1fr) !important;
            gap: 6px;
          }

          .invoice-service-row {
            grid-template-columns: minmax(0,1fr) auto;
            gap: 8px;
            padding: 11px 12px;
          }

          .invoice-service-name {
            grid-column: 1 / -1;
          }

          .invoice-service-price { grid-column: 1; }
          .invoice-remove-button { grid-column: 2; grid-row: 2; }

          .dashboard-header {
            padding: 18px !important;
            border-radius: 16px !important;
            margin-bottom: 18px !important;
          }

          .dashboard-header h1 {
            font-size: 25px !important;
            line-height: 1.5;
          }

          .dashboard-header p {
            line-height: 1.8;
            font-size: 13px;
          }

          .dashboard-header > div:first-child {
            font-size: 12px !important;
          }

          .dashboard-header button {
            flex: 1 1 140px;
            min-height: 44px;
          }

          .dashboard-section {
            padding: 15px !important;
            border-radius: 14px !important;
          }

          .invoice-grid {
            grid-template-columns: minmax(0,1fr) !important;
            gap: 14px !important;
          }

          .invoice-grid > * {
            width: 100%;
            min-width: 0;
          }

          .invoice-grid button {
            width: 100%;
            min-height: 44px;
          }

          .invoice-phone-row {
            flex-wrap: wrap;
          }

          .invoice-phone-row input {
            flex: 1 1 100%;
          }

          .invoice-phone-row button {
            flex: 1 1 100%;
          }

          .dashboard-card-grid {
            grid-template-columns: repeat(2,minmax(0,1fr)) !important;
            gap: 10px !important;
          }

          .dashboard-card-grid > div {
            min-width: 0;
            padding: 14px !important;
            border-radius: 13px !important;
          }

          .dashboard-card-grid h2 {
            font-size: 18px !important;
            line-height: 1.6;
          }

          .dashboard-card-grid span {
            font-size: 12px !important;
          }

          .dashboard-links-grid {
            grid-template-columns: repeat(2,minmax(0,1fr)) !important;
            gap: 10px !important;
          }

          .dashboard-link {
            min-width: 0;
            padding: 15px !important;
            border-radius: 13px !important;
          }

          .dashboard-link h3 {
            font-size: 14px !important;
            line-height: 1.6;
          }

          .dashboard-link p {
            font-size: 12px !important;
          }

          .dashboard-link > div {
            font-size: 25px !important;
          }

          .dashboard-main input,
          .dashboard-main select,
          .dashboard-main textarea {
            font-size: 16px !important;
            min-height: 44px;
          }

          .dashboard-main button {
            min-height: 44px;
          }

          .dashboard-main textarea {
            min-height: 85px;
          }

          .dashboard-table-wrap {
            border-radius: 8px;
          }

          .dashboard-main h2 {
            line-height: 1.5;
          }
        }

        @media (max-width: 380px) {
          .dashboard-card-grid,
          .dashboard-links-grid {
            grid-template-columns: 1fr !important;
          }

          .dashboard-header h1 {
            font-size: 22px !important;
          }

          .dashboard-header {
            padding: 15px !important;
          }
        }
      
        /* تحسين وضوح الخط على الموبايل والكمبيوتر */
        .dashboard-main { font-size: 18px !important; line-height: 1.85 !important; }
        .dashboard-main p, .dashboard-main label { font-size: 17px !important; line-height: 1.9 !important; }
        .dashboard-main button, .dashboard-main input, .dashboard-main select, .dashboard-main textarea {
          font-size: 17px !important; min-height: 48px !important;
        }
        .dashboard-main h2 { font-size: 25px !important; line-height: 1.55 !important; }
        .dashboard-main h3 { font-size: 20px !important; line-height: 1.6 !important; }
        .dashboard-main table th, .dashboard-main table td { font-size: 16px !important; line-height: 1.75 !important; }
        .dashboard-main small { font-size: 14px !important; line-height: 1.7 !important; }
        @media (max-width: 600px) {
          .dashboard-main { font-size: 17px !important; line-height: 1.85 !important; }
          .dashboard-main p, .dashboard-main label { font-size: 16px !important; }
          .dashboard-main button, .dashboard-main input, .dashboard-main select, .dashboard-main textarea {
            font-size: 16px !important; min-height: 48px !important;
          }
          .dashboard-main h2 { font-size: 22px !important; }
          .dashboard-main h3 { font-size: 18px !important; }
          .dashboard-main table th, .dashboard-main table td { font-size: 15px !important; }
          .dashboard-header p { font-size: 15px !important; }
          .dashboard-header > div:first-child { font-size: 13px !important; }
          .dashboard-card-grid span { font-size: 14px !important; }
          .dashboard-link h3 { font-size: 16px !important; }
          .dashboard-link p { font-size: 14px !important; }
        }
        .dashboard-header .backup-compact-button {
          flex: 0 0 auto !important;
          min-height: 34px !important;
          padding: 6px 9px !important;
          font-size: 12px !important;
          line-height: 1.3 !important;
        }

`}</style>

      {/* رأس الصفحة */}
      <header
        className="dashboard-header"
        style={{
          background: "linear-gradient(135deg,#382337,#70445f)",
          border: "1px solid #a98662",
          color: "white",
          padding: "32px",
          borderRadius: "22px",
          marginBottom: "25px",
          boxShadow: "0 8px 25px rgba(0,0,0,.25)",
        }}
      >
        <div
          style={{
            color: "#e6c58c",
            fontSize: "14px",
            letterSpacing: "2px",
          }}
        >
          MALAK BEAUTY SALON
        </div>

        <h1 style={{ fontSize: "32px", margin: "12px 0" }}>
          صالون ملك للتجميل
        </h1>

        <p style={{ color: "#eadce5", margin: 0 }}>
          نظام استقبال العميلات وإدارة الصالون
        </p>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
            marginTop: "22px",
          }}
        >
          <span
            style={{
              background: "#ffffff18",
              border: "1px solid #ffffff40",
              borderRadius: "9px",
              padding: "9px 13px",
              fontSize: "13px",
            }}
          >
            📅 {today}
          </span>

          <button
            type="button"
            onClick={() => {
              loadDashboard();
              loadServices();
            }}
            disabled={loading}
            className="gold-button"
          >
            {loading ? "جاري التحديث..." : "↻ تحديث البيانات"}
          </button>

          <button
            type="button"
            onClick={handleLogout}
            style={{
              background: "#fff",
              color: "#59344e",
              border: "none",
              borderRadius: "9px",
              padding: "11px 17px",
              cursor: "pointer",
              fontWeight: "bold",
            }}
          >
            تسجيل الخروج
          </button>

          {role === "manager" && <BackupButton placement="header" />}
        </div>
      </header>

      {errorMessage && (
        <div
          style={{
            background: "#fff0f0",
            color: "#a12635",
            border: "1px solid #f2c5cb",
            padding: "15px",
            borderRadius: "12px",
            marginBottom: "20px",
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* شاشة استقبال العميلة */}
      <section
        className="dashboard-section"
        style={{
          ...sectionStyle,
          background: "linear-gradient(145deg,#352638,#29202e)",
          border: "1px solid #a98662",
          marginBottom: "30px",
          color: "#fff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "22px",
          }}
        >
          <div>
            <div
              style={{
                color: "#e6c58c",
                fontSize: "13px",
                letterSpacing: "1px",
              }}
            >
              CUSTOMER RECEPTION
            </div>

            <h2 style={{ margin: "8px 0", color: "#f0d6a8" }}>
              استقبال عميلة جديدة
            </h2>

            <p style={{ color: "#d6c5d1", margin: 0, fontSize: "13px" }}>
              تسجيل بيانات العميلة وإعداد فاتورة الخدمات
            </p>
          </div>

          <span
            style={{
              border: "1px solid #b88b4a",
              color: "#e6c58c",
              padding: "9px 15px",
              borderRadius: "30px",
              fontSize: "13px",
            }}
          >
            فاتورة جديدة
          </span>
        </div>

        <form onSubmit={saveInvoice} style={{ display: "grid", gap: "18px" }}>
          <div className="invoice-form-card">
          <h3 className="invoice-section-heading">👩 بيانات العميلة والموعد</h3>
          <div
            className="invoice-grid"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "18px",
            }}
          >
            <div>
              <label style={labelStyle}>رقم هاتف العميلة</label>

              <div className="invoice-phone-row">
                <input
                  style={inputStyle}
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  value={customerPhone}
                  onChange={(e) => {
                    const value = normalizePhone(e.target.value);

                    customerPhoneRef.current = value;
                    setCustomerPhone(value);
                    setCustomerName("");
                    setCustomerFound(null);
                    setCustomerMessage("");
                    setFormError("");
                    setFormMessage("");
                  }}
                  placeholder="أدخلي رقم الهاتف"
                  required
                />

                <button
                  type="button"
                  className="gold-button"
                  onClick={() => findCustomer(customerPhone)}
                >
                  بحث
                </button>
              </div>

              {customerMessage && (
                <p style={{ color: "#e6c58c", fontSize: "13px" }}>
                  {customerMessage}
                </p>
              )}
            </div>

            <div>
              <label style={labelStyle}>اسم العميلة</label>

              <input
                style={inputStyle}
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setCustomerFound(null);
                  setFormError("");
                  setFormMessage("");
                }}
                placeholder="ابحثي بالاسم أو اكتبي اسم عميلة جديدة"
                required
              />
              {customerMatches.length > 0 && (
                <div style={{ marginTop: 6, border: "1px solid #e7cfda", borderRadius: 10, background: "#fff", overflow: "hidden" }}>
                  {customerMatches.map((customer) => (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => selectCustomerByName(customer)}
                      style={{ display: "block", width: "100%", padding: "10px 12px", border: 0, borderBottom: "1px solid #f0e4ea", background: "#fff", color: "#422536", textAlign: "right", cursor: "pointer" }}
                    >
                      {customer.full_name} — {customer.phone || "بدون رقم هاتف"}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label style={labelStyle}>تاريخ الموعد (اختياري)</label>

              <input
                style={inputStyle}
                type="date"
                value={bookingDate}
                onChange={(e) => setBookingDate(e.target.value)}
              />
            </div>

            <div>
              <label style={labelStyle}>وقت الموعد (اختياري)</label>

              <input
                style={inputStyle}
                type="time"
                value={bookingTime}
                onChange={(e) => setBookingTime(e.target.value)}
              />
            </div>
          </div>
          </div>

          <div className="invoice-form-card">
            <h3 className="invoice-section-heading">✂️ اختيار خدمات الفاتورة</h3>

            <div
              className="invoice-grid"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr auto",
                gap: "10px",
                alignItems: "end",
              }}
            >
              <div
                ref={servicePickerRef}
                style={{ position: "relative" }}
              >
                <label style={labelStyle}>الخدمات المتاحة</label>

                <input
                  style={inputStyle}
                  type="search"
                  value={serviceSearch}
                  onFocus={() => setServiceResultsOpen(true)}
                  onChange={(e) => {
                    setServiceSearch(e.target.value);
                    setServiceToAdd("");
                    setServiceResultsOpen(true);
                  }}
                  placeholder="ابحثي عن الخدمة المطلوبة..."
                />

                {serviceResultsOpen && (
                  <div
                    style={{
                      position: "absolute",
                      top: "100%",
                      right: 0,
                      left: 0,
                      zIndex: 100,
                      background: "#fff",
                      border: "1px solid #e7cfda",
                      borderRadius: "10px",
                      marginTop: "5px",
                      maxHeight: "230px",
                      overflowY: "auto",
                      boxShadow: "0 8px 20px rgba(0,0,0,.2)",
                    }}
                  >
                    {filteredServices.length > 0 ? (
                      filteredServices.map((service) => (
                        <button
                          key={service.id}
                          type="button"
                          onClick={() => {
                            setServiceToAdd(String(service.id));
                            setServiceSearch(service.service_name);
                            setServiceResultsOpen(false);
                          }}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "10px",
                            width: "100%",
                            padding: "13px",
                            border: "none",
                            borderBottom: "1px solid #f0e4ea",
                            background:
                              String(service.id) === String(serviceToAdd)
                                ? "#f8edf3"
                                : "#fff",
                            color: "#422536",
                            textAlign: "right",
                            cursor: "pointer",
                            fontSize: "14px",
                          }}
                        >
                          <span>{service.service_name}</span>
                          <strong
                            style={{
                              color: "#8d5d32",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {money(service.price)}
                          </strong>
                        </button>
                      ))
                    ) : (
                      <p
                        style={{
                          color: "#927d89",
                          padding: "12px",
                          margin: 0,
                          textAlign: "center",
                        }}
                      >
                        لا توجد خدمات مطابقة للبحث
                      </p>
                    )}
                  </div>
                )}

                {serviceToAdd && (
                  <p style={{ color: "#e6c58c", fontSize: "13px" }}>
                    تم اختيار الخدمة: {serviceSearch}
                  </p>
                )}
              </div>

              <button
                type="button"
                className="gold-button"
                onClick={addService}
              >
                + إضافة خدمة
              </button>
            </div>
          </div>

          {/* تفاصيل الفاتورة */}
          <div className="invoice-details-card">
            <h3 style={{ color: "#70445f", margin: "0 0 20px", paddingBottom: "14px", borderBottom: "2px solid #ead9e2" }}>🧾 تفاصيل الفاتورة</h3>

            {selectedServices.length === 0 ? (
              <div className="invoice-empty-state">
                <span aria-hidden="true">🧾</span>
                <p>اختاري خدمة بالأعلى لتظهر هنا تفاصيل الفاتورة.</p>
              </div>
            ) : (
              <div className="invoice-service-list">
                {selectedServices.map((service, index) => (
                  <div className="invoice-service-row" key={service.id}>
                    <div className="invoice-service-name">
                      <span className="invoice-service-number">{index + 1}</span>
                      <span>{service.service_name}</span>
                    </div>
                    <strong className="invoice-service-price">{money(service.price)}</strong>
                    <button
                      type="button"
                      className="invoice-remove-button"
                      onClick={() => removeService(service.id)}
                      aria-label={`حذف خدمة ${service.service_name}`}
                    >
                      حذف
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* ملخص الفاتورة */}
            <div className="invoice-summary-grid">
              <div className="invoice-summary-item">
                <span>إجمالي الخدمات</span>
                <strong>{money(invoiceTotal)}</strong>
              </div>

              <div className="invoice-summary-item invoice-discount-item">
                <label htmlFor="invoice-discount">الخصم</label>
                <div className="invoice-discount-input">
                  <input
                    id="invoice-discount"
                    type="number"
                    min="0"
                    max={invoiceTotal}
                    step="0.01"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    placeholder="0"
                    aria-label="قيمة الخصم بالجنيه"
                  />
                  <span>جنيه</span>
                </div>
              </div>

              <div className="invoice-summary-item invoice-summary-total">
                <span>الصافي المطلوب</span>
                <strong>{money(netInvoiceTotal)}</strong>
              </div>
            </div>

            <div className="invoice-payment-row">
              <label htmlFor="invoice-payment-method">طريقة الدفع</label>
              <select
                id="invoice-payment-method"
                style={inputStyle}
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
              >
                <option value="cash">نقدًا (كاش)</option>
                <option value="instapay">إنستا باي</option>
                <option value="vodafone_cash">فودافون كاش</option>
              </select>
            </div>

          </div>

          <div style={{ marginBottom: "20px" }}>
            <label style={labelStyle}>ملاحظات</label>

            <textarea
              style={{
                ...inputStyle,
                minHeight: "85px",
                resize: "vertical",
              }}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي ملاحظات خاصة بالعميلة أو الخدمات..."
            />
          </div>

          {formError && (
            <div
              style={{
                background: "#fff0f0",
                color: "#a12635",
                padding: "13px",
                borderRadius: "9px",
                marginBottom: "15px",
              }}
            >
              {formError}
            </div>
          )}

          {formMessage && (
            <div
              style={{
                background: "#e8f7ed",
                color: "#28633e",
                padding: "13px",
                borderRadius: "9px",
                marginBottom: "15px",
                lineHeight: "1.9",
                overflowWrap: "anywhere",
              }}
            >
              {formMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="gold-button invoice-save-button"
            style={{
              width: "100%",
              padding: "16px",
              fontSize: "17px",
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving
              ? "جاري حفظ الفاتورة..."
              : "حفظ"}
          </button>
        </form>
      </section>

      {/* ملخص الصالون */}
      <div style={{ marginBottom: "15px" }}>
        <h2 style={{ color: "#e6c58c", fontSize: "21px" }}>
          ملخص الصالون
        </h2>

        <p style={{ color: "#c5afbf", fontSize: "14px" }}>
          نظرة سريعة على أداء الصالون اليوم
        </p>
      </div>

      {loading ? (
        <div style={{ ...sectionStyle, color: "#422536" }}>
          جاري تحميل بيانات لوحة التحكم...
        </div>
      ) : (
        <>
          {/* بطاقات الإحصائيات */}
          <section className="dashboard-card-grid">
            {cards.map((card) => (
              <div
                key={card.title}
                style={{
                  background: "#352638",
                  border: "1px solid #6c5368",
                  borderTop: `5px solid ${card.color}`,
                  borderRadius: "17px",
                  padding: "21px",
                  boxShadow: "0 5px 18px rgba(0,0,0,.15)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <span style={{ color: "#ddcbd7", fontSize: "14px" }}>
                    {card.title}
                  </span>

                  <span style={{ fontSize: "24px" }}>
                    {card.icon}
                  </span>
                </div>

                <h2
                  style={{
                    color: card.color,
                    margin: "17px 0 0",
                    fontSize: "23px",
                    overflowWrap: "anywhere",
                  }}
                >
                  {card.value}
                </h2>
              </div>
            ))}
          </section>

          {/* أقسام الإدارة */}
          <section>
            <h2 style={{ color: "#e6c58c", marginBottom: "18px" }}>
              أقسام إدارة الصالون
            </h2>

            <div className="dashboard-links-grid">
              {links.filter((item) => role === "manager" || !["/customers", "/services", "/accounting"].includes(item.href)).map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="dashboard-link"
                  style={{
                    display: "block",
                    background: "#352638",
                    border: "1px solid #6c5368",
                    borderRadius: "16px",
                    padding: "22px",
                    textDecoration: "none",
                    color: "#fff",
                    boxShadow: "0 4px 14px rgba(0,0,0,.12)",
                  }}
                >
                  <div style={{ fontSize: "30px", marginBottom: "13px" }}>
                    {item.icon}
                  </div>

                  <h3
                    style={{
                      color: "#e6c58c",
                      fontSize: "17px",
                      margin: "0 0 9px",
                    }}
                  >
                    {item.title}
                  </h3>

                  <p
                    style={{
                      color: "#c5afbf",
                      fontSize: "13px",
                      lineHeight: "1.7",
                      margin: 0,
                    }}
                  >
                    {item.description}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}

      

      <footer
        style={{
          textAlign: "center",
          color: "#b99eaf",
          fontSize: "12px",
          marginTop: "35px",
          padding: "18px",
        }}
      >
        MALAK BEAUTY SALON — نظام إدارة الصالون
      </footer>
    </main>
  );
}

export default function Home() {
  return (
    <AuthGuard>
      <Dashboard />
    </AuthGuard>
  );
}

